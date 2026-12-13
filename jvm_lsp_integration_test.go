package main

import (
	"bufio"
	"context"
	"encoding/json"
	"fmt"
	"io"
	"net/url"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"testing"
	"time"
)

// These tests actually start the bundled JVM language servers and complete an
// LSP `initialize` handshake. They are slow (tens of seconds) and depend on
// the bundled runtimes, so they only run when explicitly enabled:
//
//	MERVCODE_JVM_LSP_INTEGRATION=1 go test -run TestJVM_LSPHandshake -v
//
// They are the real acceptance check for "the server starts and answers",
// distinct from the fast unit tests that only inspect configuration.

func requireJVMLSPIntegration(t *testing.T) {
	t.Helper()
	if os.Getenv("MERVCODE_JVM_LSP_INTEGRATION") != "1" {
		t.Skip("set MERVCODE_JVM_LSP_INTEGRATION=1 to run real language-server handshakes")
	}
}

type lspMessage struct {
	JSONRPC string          `json:"jsonrpc"`
	ID      json.RawMessage `json:"id,omitempty"`
	Method  string          `json:"method,omitempty"`
	Params  json.RawMessage `json:"params,omitempty"`
	Result  json.RawMessage `json:"result,omitempty"`
	Error   json.RawMessage `json:"error,omitempty"`
}

func writeLSPMessage(w io.Writer, payload any) error {
	data, err := json.Marshal(payload)
	if err != nil {
		return err
	}
	if _, err := fmt.Fprintf(w, "Content-Length: %d\r\n\r\n", len(data)); err != nil {
		return err
	}
	_, err = w.Write(data)
	return err
}

func readLSPMessage(r *bufio.Reader) (*lspMessage, error) {
	length := 0
	for {
		line, err := r.ReadString('\n')
		if err != nil {
			return nil, err
		}
		line = strings.TrimRight(line, "\r\n")
		if line == "" {
			break
		}
		if strings.HasPrefix(strings.ToLower(line), "content-length:") {
			_, _ = fmt.Sscanf(strings.TrimSpace(line[len("content-length:"):]), "%d", &length)
		}
	}
	if length <= 0 {
		return nil, fmt.Errorf("missing or invalid Content-Length")
	}
	body := make([]byte, length)
	if _, err := io.ReadFull(r, body); err != nil {
		return nil, err
	}
	var msg lspMessage
	if err := json.Unmarshal(body, &msg); err != nil {
		return nil, err
	}
	return &msg, nil
}

// handshake starts cmd, sends initialize/initialized, waits for the initialize
// response (skipping notifications/progress), then shuts the server down.
func handshake(t *testing.T, name string, ctx context.Context, command string, args []string, env []string, root string) {
	t.Helper()

	cmd := exec.CommandContext(ctx, command, args...)
	cmd.Dir = root
	cmd.Env = mergeEnv(os.Environ(), env)

	stdin, err := cmd.StdinPipe()
	if err != nil {
		t.Fatalf("%s: stdin: %v", name, err)
	}
	stdout, err := cmd.StdoutPipe()
	if err != nil {
		t.Fatalf("%s: stdout: %v", name, err)
	}
	stderr, err := cmd.StderrPipe()
	if err != nil {
		t.Fatalf("%s: stderr: %v", name, err)
	}

	if err := cmd.Start(); err != nil {
		t.Fatalf("%s: start: %v", name, err)
	}
	t.Cleanup(func() {
		_ = stdin.Close()
		if cmd.Process != nil {
			_ = cmd.Process.Kill()
		}
		_ = cmd.Wait()
	})

	// Drain stderr so a chatty server cannot block on a full pipe.
	go func() {
		scanner := bufio.NewScanner(stderr)
		scanner.Buffer(make([]byte, 0, 64*1024), 1024*1024)
		for scanner.Scan() {
			t.Logf("%s stderr: %s", name, scanner.Text())
		}
	}()

	rootURI := "file://" + filepath.ToSlash(root)
	if u, err := url.Parse(rootURI); err == nil {
		rootURI = u.String()
	}
	initParams := map[string]any{
		"processId": nil,
		"rootUri":   rootURI,
		"rootPath":  root,
		"capabilities": map[string]any{
			"textDocument": map[string]any{
				"hover":          map[string]any{"contentFormat": []string{"markdown", "plaintext"}},
				"completion":     map[string]any{"completionItem": map[string]any{"snippetSupport": true}},
				"definition":     map[string]any{},
				"references":     map[string]any{},
				"documentSymbol": map[string]any{"hierarchicalDocumentSymbolSupport": true},
			},
			"workspace": map[string]any{
				"workspaceFolders": true,
			},
		},
		"workspaceFolders": []map[string]any{{"uri": rootURI, "name": filepath.Base(root)}},
	}

	if err := writeLSPMessage(stdin, map[string]any{
		"jsonrpc": "2.0",
		"id":      1,
		"method":  "initialize",
		"params":  initParams,
	}); err != nil {
		t.Fatalf("%s: write initialize: %v", name, err)
	}
	if err := writeLSPMessage(stdin, map[string]any{
		"jsonrpc": "2.0",
		"method":  "initialized",
		"params":  map[string]any{},
	}); err != nil {
		t.Fatalf("%s: write initialized: %v", name, err)
	}

	reader := bufio.NewReaderSize(stdout, 1<<20)
	deadline := time.Now().Add(3 * time.Minute)
	var initResult json.RawMessage
	for time.Now().Before(deadline) {
		if ctx.Err() != nil {
			t.Fatalf("%s: context ended before initialize response: %v", name, ctx.Err())
		}
		msg, err := readLSPMessage(reader)
		if err != nil {
			t.Fatalf("%s: read: %v", name, err)
		}
		if string(msg.ID) == "1" {
			if len(msg.Error) > 0 && string(msg.Error) != "null" {
				t.Fatalf("%s: initialize error: %s", name, msg.Error)
			}
			initResult = msg.Result
			break
		}
	}

	if len(initResult) == 0 {
		t.Fatalf("%s: no initialize response within timeout", name)
	}
	var decoded struct {
		Capabilities map[string]any `json:"capabilities"`
	}
	if err := json.Unmarshal(initResult, &decoded); err != nil {
		t.Fatalf("%s: decode initialize result: %v", name, err)
	}
	if len(decoded.Capabilities) == 0 {
		t.Fatalf("%s: initialize result has no capabilities: %s", name, initResult)
	}
	t.Logf("%s: initialize ok, %d capability keys", name, len(decoded.Capabilities))

	// Best-effort graceful shutdown; the cleanup kill is authoritative.
	_ = writeLSPMessage(stdin, map[string]any{"jsonrpc": "2.0", "id": 2, "method": "shutdown", "params": nil})
	_ = writeLSPMessage(stdin, map[string]any{"jsonrpc": "2.0", "method": "exit"})
}

func TestJVM_LSPHandshake_JDTLS(t *testing.T) {
	requireJVMLSPIntegration(t)
	isolateJVMRuntime(t)
	root := copyFixture(t, "java-app")

	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Minute)
	defer cancel()

	command, args, env, err := ResolveJDTLS(ctx, root)
	if err != nil {
		t.Fatalf("ResolveJDTLS: %v", err)
	}
	handshake(t, "jdtls", ctx, command, args, env, root)
}

func TestJVM_LSPHandshake_KotlinLSP(t *testing.T) {
	requireJVMLSPIntegration(t)
	isolateJVMRuntime(t)
	root := copyFixture(t, "kotlin-app")

	ctx, cancel := context.WithTimeout(context.Background(), 10*time.Minute)
	defer cancel()

	command, args, env, err := ResolveKotlinLS(ctx, root)
	if err != nil {
		t.Fatalf("ResolveKotlinLS: %v", err)
	}
	handshake(t, "kotlin-lsp", ctx, command, args, env, root)
}
