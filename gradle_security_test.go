package main

import (
	"archive/zip"
	"context"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"testing"
)

func TestFetchTextRejectsNonHTTPS(t *testing.T) {
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		_, _ = w.Write([]byte("checksum-value"))
	}))
	defer server.Close()

	if _, err := fetchText(server.URL); err == nil {
		t.Fatal("fetchText accepted a plain HTTP URL")
	}
}

func TestDownloadWithProgressRejectsNonHTTPS(t *testing.T) {
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		_, _ = w.Write([]byte("payload"))
	}))
	defer server.Close()

	dest := filepath.Join(t.TempDir(), "download.bin")
	// t.Context() needs Go 1.24 while go.mod declares 1.23, and this test only
	// needs a context that is never cancelled.
	if err := downloadWithProgress(context.Background(), server.URL, dest, nil); err == nil {
		t.Fatal("downloadWithProgress accepted a plain HTTP URL")
	}
	if _, err := os.Stat(dest); err == nil {
		t.Fatal("downloadWithProgress created a file for a rejected URL")
	}
}

func TestUnzipRejectsSymlinkEntry(t *testing.T) {
	archive := filepath.Join(t.TempDir(), "bad.zip")
	f, err := os.Create(archive)
	if err != nil {
		t.Fatal(err)
	}
	zw := zip.NewWriter(f)
	hdr := &zip.FileHeader{Name: "link", Method: zip.Store}
	hdr.SetMode(os.ModeSymlink | 0o777)
	w, err := zw.CreateHeader(hdr)
	if err != nil {
		t.Fatal(err)
	}
	_, _ = w.Write([]byte("../../outside"))
	if err := zw.Close(); err != nil {
		t.Fatal(err)
	}
	if err := f.Close(); err != nil {
		t.Fatal(err)
	}

	if err := unzip(archive, t.TempDir()); err == nil {
		t.Fatal("unzip accepted a symlink entry")
	}
}

func TestUnzipRejectsParentTraversal(t *testing.T) {
	archive := filepath.Join(t.TempDir(), "bad.zip")
	f, err := os.Create(archive)
	if err != nil {
		t.Fatal(err)
	}
	zw := zip.NewWriter(f)
	w, err := zw.Create("../escaped.txt")
	if err != nil {
		t.Fatal(err)
	}
	_, _ = w.Write([]byte("escaped"))
	if err := zw.Close(); err != nil {
		t.Fatal(err)
	}
	if err := f.Close(); err != nil {
		t.Fatal(err)
	}

	dest := filepath.Join(t.TempDir(), "dest")
	if err := os.MkdirAll(dest, 0o755); err != nil {
		t.Fatal(err)
	}
	if err := unzip(archive, dest); err == nil {
		t.Fatal("unzip accepted a path traversal entry")
	}
	if _, err := os.Stat(filepath.Join(filepath.Dir(dest), "escaped.txt")); err == nil {
		t.Fatal("unzip wrote outside the destination directory")
	}
}
