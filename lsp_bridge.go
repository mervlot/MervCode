package main

import (
	"bufio"
	"context"
	"crypto/rand"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"log"
	"net"
	"net/http"
	"os"
	"os/exec"
	"path/filepath"
	"sort"
	"strconv"
	"strings"
	"sync"
	"time"

	"merv-code/internal/logging"

	"github.com/gorilla/websocket"
	wailsRuntime "github.com/wailsapp/wails/v2/pkg/runtime"
)

// ============================================================================
// Generic, language-agnostic LSP-over-WebSocket bridge.
//
// Monaco/the browser can't speak stdin/stdout, and language servers only
// speak LSP's Content-Length-framed protocol over stdio. This bridge is
// the translation layer: it runs a small local WebSocket server, and for
// every connection it spawns the requested language's server process
// (looked up from the `toolchains` registry in toolchain.go — the SAME
// registry formatters use) and shuttles bytes between the two, converting
// framing in both directions.
//
// To add a new language server, you don't touch this file at all — just
// add an entry to `toolchains` in toolchain.go with its LSP command/args.
// ============================================================================

const lspMaxMessageSize = 32 << 20 // 32 MiB

type lspSession struct {
	lang      string
	root      string
	createdAt time.Time
}

// lspSessionTTL is how long a minted (lang, root) token stays valid. Tokens are
// one-shot, but a frontend that calls CreateLSPSession and never opens the
// socket (crashed window, cancelled promise, reconnect timer leak) would
// otherwise leave an entry in bridge.sessions forever - see
// docs/AUDIT_SUGGESTIONS.md B5.
const lspSessionTTL = 60 * time.Second

type lspBridge struct {
	mu       sync.Mutex
	listener net.Listener
	server   *http.Server
	sessions map[string]*lspSession    // one-shot token -> session info
	running  map[string]*LSPServerInfo // token -> live/recent server, for the Dev Tools inspector
	live     sync.WaitGroup            // per-session goroutines, joined on shutdown
	ctx      context.Context
}

var lspLog = logging.For("lsp")

var bridge = &lspBridge{
	sessions: make(map[string]*lspSession),
	running:  make(map[string]*LSPServerInfo),
}

// sweepExpiredSessionsLocked drops minted tokens that were never dialled.
// Caller must hold bridge.mu.
func sweepExpiredSessionsLocked(now time.Time) {
	for token, sess := range bridge.sessions {
		if sess == nil || now.Sub(sess.createdAt) > lspSessionTTL {
			delete(bridge.sessions, token)
		}
	}
}

// LSPServerInfo describes one spawned language server process, surfaced to
// the frontend's Dev Tools / LSP Inspector panel (see editor/lsp/logger.ts).
type LSPServerInfo struct {
	ID        string    `json:"id"`
	Lang      string    `json:"lang"`
	Root      string    `json:"root"`
	Command   string    `json:"command"`
	Pid       int       `json:"pid"`
	StartedAt time.Time `json:"startedAt"`
	Status    string    `json:"status"` // "running" | "stopped" | "crashed"

	cancel context.CancelFunc
}

// ListLSPServers returns a snapshot of every language server the bridge has
// spawned this session (running or recently exited), newest first.
func (a *App) ListLSPServers() []*LSPServerInfo {
	bridge.mu.Lock()
	defer bridge.mu.Unlock()

	out := make([]*LSPServerInfo, 0, len(bridge.running))
	for _, info := range bridge.running {
		copy := *info
		out = append(out, &copy)
	}
	sort.Slice(out, func(i, j int) bool { return out[i].StartedAt.After(out[j].StartedAt) })
	return out
}

// KillLSPServer force-stops a running server by ID (as shown in the
// inspector). This is a hard stop, not a graceful shutdown/exit handshake -
// intended for "this server is stuck, kill it" from the Dev Tools panel.
// The frontend LSPConnection detects the resulting socket close and decides
// whether to reconnect.
func (a *App) KillLSPServer(id string) error {
	bridge.mu.Lock()
	info, ok := bridge.running[id]
	bridge.mu.Unlock()

	if !ok {
		return fmt.Errorf("no running LSP server with id %s", id)
	}
	info.cancel()
	return nil
}

var wsUpgrader = websocket.Upgrader{
	// Loopback-only: the bridge listens on 127.0.0.1 and every session is
	// gated by a random one-shot token, so this only needs to reject
	// requests that somehow didn't originate from this machine.
	CheckOrigin: func(r *http.Request) bool {
		host, _, err := net.SplitHostPort(r.RemoteAddr)
		if err != nil {
			return false
		}
		ip := net.ParseIP(host)
		return ip != nil && ip.IsLoopback()
	},
}

// startLSPBridge boots the WebSocket bridge once, lazily, on first use.
func (a *App) startLSPBridge() error {
	bridge.mu.Lock()
	defer bridge.mu.Unlock()

	if bridge.listener != nil {
		return nil
	}

	listener, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		return fmt.Errorf("listen for LSP bridge: %w", err)
	}

	mux := http.NewServeMux()
	mux.HandleFunc("/lsp", a.handleLSPWebSocket)

	bridge.server = &http.Server{Handler: mux, ReadHeaderTimeout: 5 * time.Second}
	bridge.listener = listener
	bridge.ctx = a.ctx

	go func() {
		defer logging.Recover("lsp-bridge-server")
		if err := bridge.server.Serve(listener); err != nil && !errors.Is(err, http.ErrServerClosed) {
			lspLog.Errorf("bridge server error: %v", err)
			log.Printf("[LSP bridge] server error: %v", err)
		}
	}()

	lspLog.Infof("bridge listening on %s", listener.Addr())
	log.Printf("[LSP bridge] listening on %s", listener.Addr())
	return nil
}

// StopLSPBridge shuts the bridge down (called on app shutdown).
func (a *App) StopLSPBridge() {
	bridge.mu.Lock()
	for _, info := range bridge.running {
		if info.Status == "running" {
			lspLog.Infof("stopping %s server during bridge shutdown (root=%s pid=%d)", info.Lang, info.Root, info.Pid)
			log.Printf("[LSP bridge] stopping %s server during bridge shutdown (root=%s pid=%d)", info.Lang, info.Root, info.Pid)
			info.cancel()
		}
	}
	bridge.sessions = make(map[string]*lspSession)
	bridge.mu.Unlock()
	if bridge.server != nil {
		_ = bridge.server.Close()
		bridge.listener = nil
		bridge.server = nil
	}

	// Every session runs four goroutines (wsToStdio, stdioToWS, cmd.Wait,
	// drainLSPStderr) that were never joined before. Joining them here means
	// "shutdown finished" actually means the pipes and processes are gone, not
	// just that cancel() was called. Bounded so a wedged server cannot hold
	// the app open forever (docs/AUDIT_SUGGESTIONS.md B10).
	done := make(chan struct{})
	go func() {
		bridge.live.Wait()
		close(done)
	}()
	select {
	case <-done:
	case <-time.After(lspShutdownWait):
		log.Printf("[LSP bridge] shutdown timed out after %s waiting for session goroutines", lspShutdownWait)
	}
}

// lspShutdownWait bounds how long StopLSPBridge waits for language servers to
// finish tearing down.
const lspShutdownWait = 5 * time.Second

// CreateLSPSession is called from the frontend before opening a
// WebSocket. It validates that lang has a registered LSP server, mints a
// one-shot token bound to (lang, root), and returns the ws:// URL to
// connect to. The actual language server process is spawned only once
// that WebSocket connection is made, and is killed when it closes.
func (a *App) CreateLSPSession(lang, root string) (string, error) {
	toolchainLang := canonicalToolchainLang(lang)
	log.Printf("[backend] CreateLSPSession(lang=%q toolchain=%q root=%q)", lang, toolchainLang, root)
	tc := GetToolchain(lang)
	if tc == nil || tc.LSP == nil {
		err := fmt.Errorf("no LSP server registered for %s", lang)
		log.Printf("[backend] CreateLSPSession(%q) failed: %v", lang, err)
		return "", err
	}

	// The bridge has no document URI from which it can recover a bad root, so
	// reject it here rather than silently launching a server in MervCode's
	// process directory (the previous behaviour for root=".").
	root, err := absoluteDirectory(root)
	if err != nil {
		log.Printf("[backend] CreateLSPSession(%q) invalid root %q: %v", lang, root, err)
		return "", fmt.Errorf("invalid LSP project root for %s: %w", lang, err)
	}

	// Surface KPM projects in the session setup path so the bridge-file
	// generation in handleLSPWebSocket is traceable. ensureKPMJVMProjectModel
	// does the real work; this is just an observable marker.
	if _, statErr := os.Stat(filepath.Join(root, "kpm.json")); statErr == nil {
		log.Printf("[backend] CreateLSPSession(%q toolchain=%q) KPM project detected at %s", lang, toolchainLang, root)
	}

	if err := a.startLSPBridge(); err != nil {
		log.Printf("[backend] CreateLSPSession(%q) bridge start failed: %v", lang, err)
		return "", err
	}

	token, err := randomToken()
	if err != nil {
		log.Printf("[backend] CreateLSPSession(%q) token failed: %v", lang, err)
		return "", err
	}

	bridge.mu.Lock()
	sweepExpiredSessionsLocked(time.Now())
	bridge.sessions[token] = &lspSession{lang: toolchainLang, root: root, createdAt: time.Now()}
	addr := bridge.listener.Addr().String()
	bridge.mu.Unlock()

	log.Printf("[backend] CreateLSPSession(%q toolchain=%q root=%q) -> ws://%s/lsp?token=%s", lang, toolchainLang, root, addr, token)
	return fmt.Sprintf("ws://%s/lsp?token=%s", addr, token), nil
}

func (a *App) handleLSPWebSocket(w http.ResponseWriter, r *http.Request) {
	token := r.URL.Query().Get("token")

	bridge.mu.Lock()
	sess, ok := bridge.sessions[token]
	if ok {
		delete(bridge.sessions, token) // one-shot
	}
	bridge.mu.Unlock()

	if !ok || time.Since(sess.createdAt) > lspSessionTTL {
		http.Error(w, "invalid or expired LSP session token", http.StatusUnauthorized)
		return
	}

	tc := GetToolchain(sess.lang)
	if tc == nil || tc.LSP == nil {
		http.Error(w, "unknown language", http.StatusBadRequest)
		return
	}

	if tc.LSP.IsAvailable != nil && !tc.LSP.IsAvailable() {
		msg := fmt.Sprintf("%s language server is not available", sess.lang)
		http.Error(w, msg, http.StatusFailedDependency)
		log.Printf("[LSP bridge] %s", msg)
		return
	}

	// For KPM-managed JVM projects (java/kotlin), make sure the standard
	// project model that the language servers actually understand exists
	// before the server imports it. ensureKPMJVMProjectModel is a no-op for
	// non-KPM roots and never overwrites user-owned Maven/Gradle/Eclipse
	// files, so it is safe to call unconditionally here for the JVM langs.
	switch sess.lang {
	case "java", "kotlin":
		if err := ensureKPMJVMProjectModel(sess.root); err != nil {
			log.Printf("[LSP bridge] KPM project model generation for %s at %s failed (continuing): %v", sess.lang, sess.root, err)
		}
		// A plain MervCode Java/Kotlin project has no build file, which would
		// leave JDTLS with an invisible project and no real classpath. Give it
		// Eclipse metadata instead (jvm_project_model.go).
		if err := ensureJVMEclipseProjectModel(sess.root); err != nil {
			log.Printf("[LSP bridge] Eclipse project model generation for %s at %s failed (continuing): %v", sess.lang, sess.root, err)
		}
	}

	var resolvedCmd string
	var resolvedArgs []string
	var resolvedEnv []string

	if tc.LSP.Resolve != nil {
		cmd, args, env, err := tc.LSP.Resolve(bridge.ctx, sess.root)
		if err != nil {
			lspLog.Errorf("resolve %s: %v", sess.lang, err)
			http.Error(w, err.Error(), http.StatusFailedDependency)
			log.Printf("[LSP bridge] resolve %s: %v", sess.lang, err)
			return
		}
		resolvedCmd, resolvedArgs, resolvedEnv = cmd, args, env
	} else {
		cmd, err := findToolBinary(tc.LSP.Command)
		if err != nil {
			lspLog.Errorf("LSP binary for %s unavailable: %v", sess.lang, err)
			http.Error(w, err.Error(), http.StatusFailedDependency)
			log.Printf("[LSP bridge] %s: %v", sess.lang, err)
			return
		}
		resolvedCmd, resolvedArgs, resolvedEnv = cmd, tc.LSP.Args, tc.LSP.Env
	}

	conn, err := wsUpgrader.Upgrade(w, r, nil)
	if err != nil {
		lspLog.Errorf("WebSocket upgrade failed: %v", err)
		log.Printf("[LSP bridge] upgrade failed: %v", err)
		return
	}
	defer conn.Close()
	conn.SetReadLimit(lspMaxMessageSize)
	log.Printf("[LSP bridge] WebSocket connected: lang=%s root=%s token=%s", sess.lang, sess.root, token)

	procCtx, cancel := context.WithCancel(bridge.ctx)
	defer cancel()

	cmd := exec.CommandContext(procCtx, resolvedCmd, resolvedArgs...)
	if sess.root != "" {
		cmd.Dir = sess.root
	}
	if len(resolvedEnv) > 0 {
		cmd.Env = mergeEnv(os.Environ(), resolvedEnv)
	}

	stdin, err := cmd.StdinPipe()
	if err != nil {
		log.Printf("[LSP bridge] stdin pipe: %v", err)
		return
	}
	stdout, err := cmd.StdoutPipe()
	if err != nil {
		log.Printf("[LSP bridge] stdout pipe: %v", err)
		return
	}
	stderr, err := cmd.StderrPipe()
	if err != nil {
		log.Printf("[LSP bridge] stderr pipe: %v", err)
		return
	}

	if err := cmd.Start(); err != nil {
		lspLog.Errorf("start %s failed: %v", tc.LSP.Command, err)
		log.Printf("[LSP bridge] start %s: %v", tc.LSP.Command, err)
		return
	}
	lspLog.Infof("%s started (root=%s pid=%d)", sess.lang, sess.root, cmd.Process.Pid)
	log.Printf("[LSP bridge] %s started (root=%s)", sess.lang, sess.root)

	info := &LSPServerInfo{
		ID:        token,
		Lang:      sess.lang,
		Root:      sess.root,
		Command:   resolvedCmd,
		Pid:       cmd.Process.Pid,
		StartedAt: time.Now(),
		Status:    "running",
		cancel:    cancel,
	}
	bridge.mu.Lock()
	stopDuplicateLSPServersLocked(token, sess.lang, sess.root)
	bridge.running[token] = info
	bridge.mu.Unlock()
	emitLSPServerEvent(bridge.ctx, "lsp:serverStarted", info)

	bridge.live.Add(4)
	go func() {
		defer bridge.live.Done()
		drainLSPStderr(bridge.ctx, token, sess.lang, stderr)
	}()

	transportErrs := make(chan error, 2)
	go func() {
		defer bridge.live.Done()
		defer logging.Recover("lsp-ws-to-stdio")
		transportErrs <- wsToStdio(conn, stdin)
	}()
	go func() {
		defer bridge.live.Done()
		defer logging.Recover("lsp-stdio-to-ws")
		transportErrs <- stdioToWS(stdout, conn)
	}()

	exited := make(chan error, 1)
	go func() {
		defer bridge.live.Done()
		defer logging.Recover("lsp-wait")
		exited <- cmd.Wait()
	}()

	var exitErr error
	select {
	case err := <-transportErrs:
		if err != nil && !isNormalWSClose(err) {
			lspLog.Warnf("transport error (%s): %v", sess.lang, err)
			log.Printf("[LSP bridge] transport error (%s): %v", sess.lang, err)
		}
		cancel()
		_ = stdin.Close()
		exitErr = <-exited
	case err := <-exited:
		exitErr = err
		if err != nil && procCtx.Err() == nil {
			lspLog.Errorf("%s exited unexpectedly: %v", sess.lang, err)
			log.Printf("[LSP bridge] %s exited: %v", sess.lang, err)
		}
	}

	// procCtx.Err() != nil means either the transport closed normally (we
	// called cancel() ourselves above) or KillLSPServer() was invoked - an
	// intentional stop either way. Anything else exiting with an error is
	// the server crashing on its own.
	status := "stopped"
	if exitErr != nil && procCtx.Err() == nil {
		status = "crashed"
	}

	bridge.mu.Lock()
	delete(bridge.running, token)
	bridge.mu.Unlock()

	info.Status = status
	emitLSPServerEvent(bridge.ctx, "lsp:serverStopped", info)

	if status == "crashed" {
		lspLog.Errorf("%s session crashed (root=%s): %v", sess.lang, sess.root, exitErr)
	} else {
		lspLog.Infof("%s session ended (root=%s, status=%s)", sess.lang, sess.root, status)
	}
	log.Printf("[LSP bridge] %s session ended (root=%s, status=%s)", sess.lang, sess.root, status)
}

func stopDuplicateLSPServersLocked(currentToken, lang, root string) {
	for token, info := range bridge.running {
		if token == currentToken || info.Status != "running" {
			continue
		}
		if info.Lang == lang && info.Root == root {
			lspLog.Warnf("stopping previous %s server for root=%s before replacing it (old pid=%d)", lang, root, info.Pid)
			log.Printf("[LSP bridge] stopping previous %s server for root=%s before replacing it (old pid=%d)", lang, root, info.Pid)
			info.cancel()
		}
	}
}

func emitLSPServerEvent(ctx context.Context, event string, info *LSPServerInfo) {
	if ctx == nil {
		return
	}
	// Copy so we never leak the unexported cancel func's enclosing state and
	// so callers can't mutate the registry's copy through the event payload.
	payload := *info
	payload.cancel = nil
	wailsRuntime.EventsEmit(ctx, event, payload)
}

// wsToStdio reads plain JSON-RPC text frames from the WebSocket (what
// Monaco's client sends) and re-frames each one with LSP's
// "Content-Length: N\r\n\r\n" header before writing it to the language
// server's stdin.
func wsToStdio(conn *websocket.Conn, dst io.Writer) error {
	for {
		_, msg, err := conn.ReadMessage()
		if err != nil {
			return err
		}
		if !json.Valid(msg) {
			return errors.New("invalid JSON-RPC message from client")
		}
		logJSONRPC("client -> server", msg)

		header := fmt.Sprintf("Content-Length: %d\r\n\r\n", len(msg))
		if _, err := io.WriteString(dst, header); err != nil {
			return err
		}
		if _, err := dst.Write(msg); err != nil {
			return err
		}
	}
}

// stdioToWS reads Content-Length-framed LSP messages from the language
// server's stdout and forwards each one as a plain WebSocket text frame
// (stripping the framing, which the browser-side JSON-RPC client doesn't
// use or expect).
func stdioToWS(src io.Reader, conn *websocket.Conn) error {
	reader := bufio.NewReader(src)
	for {
		msg, err := readLSPFrame(reader)
		if err != nil {
			return err
		}
		logJSONRPC("server -> client", msg)
		if err := conn.WriteMessage(websocket.TextMessage, msg); err != nil {
			return err
		}
	}
}

// logJSONRPC logs one raw JSON-RPC message crossing the bridge, tagging it
// with the direction it flows. Document payloads (didOpen/didChange text,
// didChange contentChanges) are summarized rather than echoed in full so
// keystrokes on large files can't flood the console, while everything else
// - initialization, hover/completion/definition, responses, diagnostics -
// is logged in full.
func logJSONRPC(direction string, msg []byte) {
	if !logging.ProtocolEnabled() {
		return
	}
	var parsed map[string]any
	if err := json.Unmarshal(msg, &parsed); err != nil {
		log.Printf("[LSP traffic] %s (unparseable, %d bytes): %q", direction, len(msg), truncateBytes(string(msg), 400))
		return
	}

	id, _ := parsed["id"]
	method, _ := parsed["method"].(string)
	payloadLabel := "params"
	payload := parsed["params"]
	if method == "" {
		method = "(response)"
		if errPayload, ok := parsed["error"]; ok {
			payloadLabel = "error"
			payload = errPayload
		} else {
			payloadLabel = "result"
			payload = parsed["result"]
		}
	}
	log.Printf("[LSP traffic] %s id=%v method=%s %s=%s", direction, id, method, payloadLabel, summarizeJSONRPCPayload(payload))
}

// summarizeJSONRPCPayload replaces document `text` fields (didOpen/didChange
// contentChanges) with truncated previews so full buffers never hit the log.
// It is used for request params, notification params, response results, and
// response errors, so every transaction crossing the WebSocket/stdio bridge has
// a useful one-line trace.
func summarizeJSONRPCPayload(v any) string {
	if v == nil {
		return "<nil>"
	}
	b, err := json.Marshal(summarizeJSONRPCValue(v))
	if err != nil {
		return fmt.Sprintf("<unmarshalable: %v>", err)
	}
	// Keep a single log line to a sane length; truncated if a server
	// sends something enormous (huge diagnostics pushes, etc.).
	return truncateBytes(string(b), 2000)
}

func summarizeJSONRPCValue(v any) any {
	switch val := v.(type) {
	case map[string]any:
		out := make(map[string]any, len(val))
		for k, child := range val {
			if k == "text" {
				if s, ok := child.(string); ok {
					out[k] = summarizeText(s)
					continue
				}
			}
			out[k] = summarizeJSONRPCValue(child)
		}
		return out
	case []any:
		out := make([]any, 0, len(val))
		for _, child := range val {
			out = append(out, summarizeJSONRPCValue(child))
		}
		return out
	default:
		return val
	}
}

const maxLoggedText = 300

func summarizeText(s string) string {
	if len(s) <= maxLoggedText {
		return s
	}
	return s[:maxLoggedText] + fmt.Sprintf("...[%d more bytes]", len(s)-maxLoggedText)
}

func truncateBytes(s string, max int) string {
	if len(s) <= max {
		return s
	}
	return s[:max] + fmt.Sprintf("...[%d more bytes]", len(s)-max)
}

func readLSPFrame(reader *bufio.Reader) ([]byte, error) {
	contentLength := -1

	for {
		line, err := reader.ReadString('\n')
		if err != nil {
			return nil, err
		}
		line = strings.TrimRight(line, "\r\n")
		if line == "" {
			break
		}

		name, value, found := strings.Cut(line, ":")
		if !found {
			continue
		}
		if strings.EqualFold(strings.TrimSpace(name), "Content-Length") {
			n, err := strconv.Atoi(strings.TrimSpace(value))
			if err != nil {
				return nil, fmt.Errorf("invalid Content-Length: %w", err)
			}
			contentLength = n
		}
	}

	if contentLength < 0 {
		return nil, errors.New("missing Content-Length header")
	}
	if contentLength > lspMaxMessageSize {
		return nil, fmt.Errorf("LSP message too large: %d bytes", contentLength)
	}

	buf := make([]byte, contentLength)
	if _, err := io.ReadFull(reader, buf); err != nil {
		return nil, err
	}
	return buf, nil
}

func drainLSPStderr(ctx context.Context, id, lang string, r io.Reader) {
	scanner := bufio.NewScanner(r)
	scanner.Buffer(make([]byte, 64*1024), 4<<20)
	for scanner.Scan() {
		line := scanner.Text()
		log.Printf("[%s] %s", lang, line)
		if ctx != nil {
			wailsRuntime.EventsEmit(ctx, "lsp:serverLog", map[string]any{
				"id":   id,
				"lang": lang,
				"line": line,
				"time": time.Now(),
			})
		}
	}
	if err := scanner.Err(); err != nil {
		lspLog.Warnf("%s stderr scan: %v", lang, err)
		log.Printf("[LSP bridge] %s stderr scan: %v", lang, err)
	}
}

func randomToken() (string, error) {
	b := make([]byte, 16)
	if _, err := rand.Read(b); err != nil {
		return "", err
	}
	return hex.EncodeToString(b), nil
}

func isNormalWSClose(err error) bool {
	return errors.Is(err, io.EOF) || websocket.IsCloseError(
		err,
		websocket.CloseNormalClosure,
		websocket.CloseGoingAway,
		websocket.CloseNoStatusReceived,
	)
}
