package main

import (
	"archive/tar"
	"archive/zip"
	"compress/gzip"
	"encoding/json"
	"fmt"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

func TestSearchInWorkspaceCapsResults(t *testing.T) {
	root := t.TempDir()
	lines := make([]string, maxSearchResults+50)
	for i := range lines {
		lines[i] = fmt.Sprintf("needle line %d", i)
	}
	if err := os.WriteFile(filepath.Join(root, "many.txt"), []byte(strings.Join(lines, "\n")), 0o644); err != nil {
		t.Fatal(err)
	}

	app := &App{}
	matches, err := app.SearchInWorkspace(root, "needle")
	if err != nil {
		t.Fatalf("SearchInWorkspace: %v", err)
	}
	if len(matches) != maxSearchResults {
		t.Fatalf("got %d matches, want cap %d", len(matches), maxSearchResults)
	}
	// Ensure the result still serializes as valid JSON for the frontend.
	if _, err := json.Marshal(matches); err != nil {
		t.Fatalf("marshal matches: %v", err)
	}
}

func TestUnzipLimits(t *testing.T) {
	archive := filepath.Join(t.TempDir(), "many.zip")
	f, err := os.Create(archive)
	if err != nil {
		t.Fatal(err)
	}
	zw := zip.NewWriter(f)
	for i := 0; i < 5; i++ {
		w, err := zw.Create(fmt.Sprintf("file-%d.txt", i))
		if err != nil {
			t.Fatal(err)
		}
		_, _ = w.Write([]byte("0123456789"))
	}
	if err := zw.Close(); err != nil {
		t.Fatal(err)
	}
	if err := f.Close(); err != nil {
		t.Fatal(err)
	}

	if err := unzipWithLimits(archive, t.TempDir(), 3, 1024); err == nil {
		t.Fatal("expected entry-count limit error")
	}
	if err := unzipWithLimits(archive, t.TempDir(), 10, 25); err == nil {
		t.Fatal("expected extracted-size limit error")
	}
	if err := unzipWithLimits(archive, t.TempDir(), 10, 1024); err != nil {
		t.Fatalf("valid archive rejected: %v", err)
	}
}

func writeTarGz(t *testing.T, path string, entries []struct {
	name string
	mode byte
	body string
}) {
	t.Helper()
	f, err := os.Create(path)
	if err != nil {
		t.Fatal(err)
	}
	gz := gzip.NewWriter(f)
	tw := tar.NewWriter(gz)
	for _, e := range entries {
		hdr := &tar.Header{Name: e.name, Mode: 0o644, Size: int64(len(e.body)), Typeflag: e.mode}
		if e.mode == tar.TypeDir {
			hdr.Size = 0
		}
		if err := tw.WriteHeader(hdr); err != nil {
			t.Fatal(err)
		}
		if e.mode != tar.TypeSymlink && e.mode != tar.TypeDir {
			if _, err := tw.Write([]byte(e.body)); err != nil {
				t.Fatal(err)
			}
		}
	}
	if err := tw.Close(); err != nil {
		t.Fatal(err)
	}
	if err := gz.Close(); err != nil {
		t.Fatal(err)
	}
	if err := f.Close(); err != nil {
		t.Fatal(err)
	}
}

func TestUntarGzRejectsTraversalAndLinks(t *testing.T) {
	dir := t.TempDir()
	bad := filepath.Join(dir, "bad.tar.gz")
	writeTarGz(t, bad, []struct {
		name string
		mode byte
		body string
	}{{name: "ok.txt", mode: tar.TypeReg, body: "ok"}, {name: "../escape.txt", mode: tar.TypeReg, body: "bad"}})
	dest := filepath.Join(dir, "dest")
	if err := os.MkdirAll(dest, 0o755); err != nil {
		t.Fatal(err)
	}
	if err := untarGz(bad, dest); err == nil {
		t.Fatal("untarGz accepted a traversal entry")
	}
	if _, err := os.Stat(filepath.Join(dir, "escape.txt")); err == nil {
		t.Fatal("untarGz wrote outside the destination directory")
	}

	link := filepath.Join(dir, "link.tar.gz")
	writeTarGz(t, link, []struct {
		name string
		mode byte
		body string
	}{{name: "link", mode: tar.TypeSymlink, body: "../../outside"}})
	if err := untarGz(link, dest); err == nil {
		t.Fatal("untarGz accepted a symlink entry")
	}

	good := filepath.Join(dir, "good.tar.gz")
	writeTarGz(t, good, []struct {
		name string
		mode byte
		body string
	}{{name: "go/bin/go", mode: tar.TypeReg, body: "binary"}})
	if err := untarGz(good, t.TempDir()); err != nil {
		t.Fatalf("untarGz rejected valid archive: %v", err)
	}
}
