package main

import (
	"bufio"
	"context"
	"encoding/json"
	"net/url"
	"os"
	"os/exec"
	"path/filepath"
	"strconv"
	"strings"
	"testing"
	"time"
)

// TestJVM_LSPFeatures_JDTLS is the end-to-end acceptance test for Java
// IntelliSense. It starts the bundled JDTLS with the exact settings shape the
// frontend now sends, opens a document, and exercises hover, completion,
// signature help and diagnostics.
//
// It is slow (JDTLS imports/indexes the project) and depends on the bundled
// runtime, so it only runs when explicitly enabled:
//
//	MERVCODE_JVM_LSP_INTEGRATION=1 go test -run TestJVM_LSPFeatures_JDTLS -v
func TestJVM_LSPFeatures_JDTLS(t *testing.T) {
	requireJVMLSPIntegration(t)
	isolateJVMRuntime(t)

	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Minute)
	defer cancel()

	root := t.TempDir()
	source := `public class Main {
    public static void main(String[] args) {
        var message = "hello";
        System.out.println(message);
        greet("merv");
    }

    static void greet(String name) {
        var upper = name.toUpperCase();
        System.out.println("hi " + upper);
    }
}
`
	sourcePath := filepath.Join(root, "Main.java")
	mustWrite(t, sourcePath, source)

	command, args, env, err := ResolveJDTLS(ctx, root)
	if err != nil {
		t.Fatalf("ResolveJDTLS: %v", err)
	}
	javaSettings := jdtlsJavaSettings(root)
	initializationOptions := jdtlsInitializationOptions(root)

	cmd := exec.CommandContext(ctx, command, args...)
	cmd.Dir = root
	cmd.Env = mergeEnv(os.Environ(), env)

	stdin, err := cmd.StdinPipe()
	if err != nil {
		t.Fatalf("stdin: %v", err)
	}
	stdout, err := cmd.StdoutPipe()
	if err != nil {
		t.Fatalf("stdout: %v", err)
	}
	stderr, err := cmd.StderrPipe()
	if err != nil {
		t.Fatalf("stderr: %v", err)
	}
	if err := cmd.Start(); err != nil {
		t.Fatalf("start jdtls: %v", err)
	}
	t.Cleanup(func() {
		_ = stdin.Close()
		if cmd.Process != nil {
			_ = cmd.Process.Kill()
		}
		_ = cmd.Wait()
	})
	go func() {
		scanner := bufio.NewScanner(stderr)
		for scanner.Scan() {
			t.Logf("jdtls stderr: %s", scanner.Text())
		}
	}()

	reader := bufio.NewReaderSize(stdout, 1<<20)
	messages := make(chan *lspMessage, 64)
	go func() {
		for {
			msg, err := readLSPMessage(reader)
			if err != nil {
				close(messages)
				return
			}
			if msg.Method != "" {
				t.Logf("jdtls -> method=%q id=%s", msg.Method, string(msg.ID))
			} else {
				t.Logf("jdtls -> response id=%s", string(msg.ID))
			}
			messages <- msg
		}
	}()

	rootURI := "file://" + filepath.ToSlash(root)
	if u, err := url.Parse(rootURI); err == nil {
		rootURI = u.String()
	}
	fileURI := "file://" + filepath.ToSlash(sourcePath)
	if u, err := url.Parse(fileURI); err == nil {
		fileURI = u.String()
	}

	serviceReady := false
	gotDiagnostics := false
	var diagnosticsForFile []string
	handleIncoming := func(msg *lspMessage) bool {
		// Server-initiated request: answer it so JDTLS can make progress.
		if msg.Method != "" && len(msg.ID) > 0 {
			var result any
			if msg.Method == "workspace/configuration" {
				var params struct {
					Items []struct {
						Section string `json:"section"`
					} `json:"items"`
				}
				_ = json.Unmarshal(msg.Params, &params)
				results := make([]any, len(params.Items))
				for i, item := range params.Items {
					if item.Section == "" || item.Section == "java" || strings.HasPrefix(item.Section, "java.") {
						results[i] = javaSettings
					} else {
						results[i] = map[string]any{}
					}
				}
				result = results
			}
			_ = writeLSPMessage(stdin, map[string]any{"jsonrpc": "2.0", "id": msg.ID, "result": result})
			return false
		}

		switch msg.Method {
		case "language/status":
			if strings.Contains(string(msg.Params), "ServiceReady") {
				serviceReady = true
				t.Logf("jdtls: ServiceReady")
			}
		case "textDocument/publishDiagnostics":
			var params struct {
				URI         string `json:"uri"`
				Diagnostics []struct {
					Message string `json:"message"`
				} `json:"diagnostics"`
			}
			if err := json.Unmarshal(msg.Params, &params); err == nil && params.URI == fileURI {
				gotDiagnostics = true
				diagnosticsForFile = diagnosticsForFile[:0]
				for _, d := range params.Diagnostics {
					diagnosticsForFile = append(diagnosticsForFile, d.Message)
				}
				t.Logf("jdtls: publishDiagnostics %d item(s): %v", len(diagnosticsForFile), diagnosticsForFile)
			}
		}
		return true
	}

	sendNotification := func(method string, params any) {
		if err := writeLSPMessage(stdin, map[string]any{"jsonrpc": "2.0", "method": method, "params": params}); err != nil {
			t.Fatalf("write %s: %v", method, err)
		}
	}
	sendRequest := func(id int, method string, params any) {
		if err := writeLSPMessage(stdin, map[string]any{"jsonrpc": "2.0", "id": id, "method": method, "params": params}); err != nil {
			t.Fatalf("write %s: %v", method, err)
		}
	}

	waitForResponse := func(id int, timeout time.Duration) (json.RawMessage, bool) {
		timer := time.NewTimer(timeout)
		defer timer.Stop()
		for {
			select {
			case msg, ok := <-messages:
				if !ok {
					t.Fatalf("jdtls closed before response to #%d", id)
				}
				if !handleIncoming(msg) {
					continue
				}
				if msg.Method == "" && len(msg.ID) > 0 && string(msg.ID) == strconv.Itoa(id) {
					if len(msg.Error) > 0 && string(msg.Error) != "null" {
						t.Logf("request #%d failed: %s", id, msg.Error)
						return nil, false
					}
					return msg.Result, true
				}
			case <-timer.C:
				return nil, false
			}
		}
	}

	request := func(id int, method string, params any, timeout time.Duration) (json.RawMessage, bool) {
		sendRequest(id, method, params)
		return waitForResponse(id, timeout)
	}

	// initialize with the same initializationOptions the frontend sends.
	initID := 1
	sendRequest(initID, "initialize", map[string]any{
		"processId": nil,
		"rootUri":   rootURI,
		"rootPath":  root,
		"workspaceFolders": []map[string]any{
			{"uri": rootURI, "name": filepath.Base(root)},
		},
		"initializationOptions": initializationOptions,
		"capabilities": map[string]any{
			"workspace": map[string]any{
				"workspaceFolders": true,
				"configuration":    true,
			},
			"textDocument": map[string]any{
				"hover":         map[string]any{"contentFormat": []string{"markdown", "plaintext"}},
				"completion":    map[string]any{"contextSupport": true},
				"signatureHelp": map[string]any{"contextSupport": true},
				"publishDiagnostics": map[string]any{
					"relatedInformation": true,
					"versionSupport":     true,
				},
				"synchronization": map[string]any{"didSave": true},
			},
		},
	})
	if result, ok := waitForResponse(initID, 2*time.Minute); !ok {
		t.Fatal("initialize did not return capabilities")
	} else {
		var decoded struct {
			Capabilities map[string]any `json:"capabilities"`
		}
		if err := json.Unmarshal(result, &decoded); err != nil || len(decoded.Capabilities) == 0 {
			t.Fatalf("initialize result has no capabilities: %s", result)
		}
		t.Logf("jdtls: initialize ok, %d capability keys", len(decoded.Capabilities))
	}

	sendNotification("initialized", map[string]any{})
	// The Java settings must travel as `settings.java`, not nested further.
	sendNotification("workspace/didChangeConfiguration", map[string]any{
		"settings": map[string]any{"java": javaSettings},
	})
	sendNotification("textDocument/didOpen", map[string]any{
		"textDocument": map[string]any{
			"uri":        fileURI,
			"languageId": "java",
			"version":    1,
			"text":       source,
		},
	})

	// Give JDTLS a chance to finish importing before the first request. Early
	// requests are valid but may legitimately return empty results.
	readyDeadline := time.Now().Add(90 * time.Second)
	for !serviceReady && time.Now().Before(readyDeadline) {
		select {
		case msg, ok := <-messages:
			if !ok {
				t.Fatal("jdtls closed while waiting for ServiceReady")
			}
			handleIncoming(msg)
		case <-time.After(time.Second):
		}
	}
	if !serviceReady {
		t.Log("jdtls: ServiceReady not observed; continuing with retries")
	}

	// ── hover ───────────────────────────────────────────────────────────
	var lastHover json.RawMessage
	hoverOK := false
	hoverID := 100
	for attempt := 0; attempt < 12 && !hoverOK; attempt++ {
		hoverID++
		result, ok := request(hoverID, "textDocument/hover", map[string]any{
			"textDocument": map[string]any{"uri": fileURI},
			"position":     map[string]any{"line": 3, "character": 20},
		}, 8*time.Second)
		if ok {
			lastHover = result
			if text, nonEmpty := hoverText(result); nonEmpty {
				t.Logf("jdtls: hover ok: %s", text)
				hoverOK = true
				break
			}
		}
		time.Sleep(2 * time.Second)
	}
	if !hoverOK {
		t.Fatalf("hover never returned contents; last result: %s", lastHover)
	}

	// ── completion ──────────────────────────────────────────────────────
	var lastCompletion json.RawMessage
	completionOK := false
	completionID := 200
	for attempt := 0; attempt < 6 && !completionOK; attempt++ {
		completionID++
		result, ok := request(completionID, "textDocument/completion", map[string]any{
			"textDocument": map[string]any{"uri": fileURI},
			"position":     map[string]any{"line": 3, "character": 19},
			"context":      map[string]any{"triggerKind": 1},
		}, 10*time.Second)
		if ok {
			lastCompletion = result
			if count := completionItems(result); count > 0 {
				t.Logf("jdtls: completion ok: %d item(s)", count)
				completionOK = true
				break
			}
		}
		time.Sleep(2 * time.Second)
	}
	if !completionOK {
		t.Fatalf("completion never returned items; last result: %s", lastCompletion)
	}

	// ── signature help ──────────────────────────────────────────────────
	signatureID := 300
	signatureResult, ok := request(signatureID, "textDocument/signatureHelp", map[string]any{
		"textDocument": map[string]any{"uri": fileURI},
		"position":     map[string]any{"line": 4, "character": 14},
		"context":      map[string]any{"triggerKind": 1, "isRetrigger": false},
	}, 20*time.Second)
	if !ok || !hasSignatures(signatureResult) {
		t.Fatalf("signature help did not return signatures: %s", signatureResult)
	}
	t.Logf("jdtls: signature help ok")

	// ── diagnostics ─────────────────────────────────────────────────────
	// Diagnostics are pushed asynchronously; the didOpen above should already
	// have produced them. If not, give the server a short grace period.
	diagDeadline := time.Now().Add(60 * time.Second)
	for !gotDiagnostics && time.Now().Before(diagDeadline) {
		select {
		case msg, ok := <-messages:
			if !ok {
				t.Fatal("jdtls closed while waiting for diagnostics")
			}
			handleIncoming(msg)
		case <-time.After(time.Second):
		}
	}
	if !gotDiagnostics {
		t.Fatal("no publishDiagnostics received for the opened document")
	}
	for _, message := range diagnosticsForFile {
		// Our settings inject a modern runtime, so `var` must be accepted.
		if strings.Contains(message, "restricted type name") {
			t.Fatalf("stale compliance level: %q", message)
		}
	}
	t.Logf("jdtls: diagnostics ok (%d item(s))", len(diagnosticsForFile))

	// Best-effort graceful shutdown; the cleanup kill is authoritative.
	_ = writeLSPMessage(stdin, map[string]any{"jsonrpc": "2.0", "id": 900, "method": "shutdown", "params": nil})
	_ = writeLSPMessage(stdin, map[string]any{"jsonrpc": "2.0", "method": "exit"})
}

// hoverText extracts a non-empty text payload from an LSP Hover result.
func hoverText(raw json.RawMessage) (string, bool) {
	if len(raw) == 0 || string(raw) == "null" {
		return "", false
	}
	var payload struct {
		Contents json.RawMessage `json:"contents"`
	}
	if err := json.Unmarshal(raw, &payload); err != nil || len(payload.Contents) == 0 {
		return "", false
	}
	var value any
	if err := json.Unmarshal(payload.Contents, &value); err != nil {
		return "", false
	}
	return anyText(value)
}

func anyText(value any) (string, bool) {
	switch v := value.(type) {
	case string:
		if strings.TrimSpace(v) != "" {
			return v, true
		}
	case map[string]any:
		for _, key := range []string{"value", "label"} {
			if s, ok := v[key].(string); ok && strings.TrimSpace(s) != "" {
				return s, true
			}
		}
		for _, nested := range v {
			if s, ok := anyText(nested); ok {
				return s, true
			}
		}
	case []any:
		for _, item := range v {
			if s, ok := anyText(item); ok {
				return s, true
			}
		}
	}
	return "", false
}

// completionItems accepts both CompletionList and CompletionItem[] responses.
func completionItems(raw json.RawMessage) int {
	if len(raw) == 0 || string(raw) == "null" {
		return 0
	}
	var list struct {
		Items []json.RawMessage `json:"items"`
	}
	if err := json.Unmarshal(raw, &list); err == nil && len(list.Items) > 0 {
		return len(list.Items)
	}
	var items []json.RawMessage
	if err := json.Unmarshal(raw, &items); err == nil {
		return len(items)
	}
	return 0
}

func hasSignatures(raw json.RawMessage) bool {
	if len(raw) == 0 || string(raw) == "null" {
		return false
	}
	var help struct {
		Signatures []json.RawMessage `json:"signatures"`
	}
	if err := json.Unmarshal(raw, &help); err != nil {
		return false
	}
	return len(help.Signatures) > 0
}
