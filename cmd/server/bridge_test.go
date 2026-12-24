package main

import (
	"context"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"github.com/coder/websocket"
)

func TestBridgeCarriesAudioBothWaysAndReportsDisconnect(t *testing.T) {
	got := make(chan []float32, 1)
	gone := make(chan struct{})
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		conn, err := websocket.Accept(w, r, nil)
		if err != nil {
			return
		}
		b := NewBridge(conn, slog.Default())
		b.OnBrowserPCM = func(p []float32) {
			b.WritePCM(p)
			got <- p
		}
		b.OnDisconnect = func() { close(gone) }
		b.Run()
	}))
	defer srv.Close()

	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()
	c, _, err := websocket.Dial(ctx, "ws"+strings.TrimPrefix(srv.URL, "http"), nil)
	if err != nil {
		t.Fatal(err)
	}
	if err := c.Write(ctx, websocket.MessageBinary, []byte{0, 64, 0, 192}); err != nil {
		t.Fatal(err)
	}
	if p := <-got; len(p) != 2 || p[0] <= 0 || p[1] >= 0 {
		t.Fatalf("unexpected samples %v", p)
	}
	if _, data, err := c.Read(ctx); err != nil || len(data) != 4 {
		t.Fatalf("echo: %d bytes, %v", len(data), err)
	}
	_ = c.Close(websocket.StatusNormalClosure, "")
	select {
	case <-gone:
	case <-ctx.Done():
		t.Fatal("disconnect not reported")
	}
}
