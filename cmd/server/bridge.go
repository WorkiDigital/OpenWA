package main

import (
	"context"
	"log/slog"
	"sync/atomic"
	"time"

	"wacalls/internal/voip/media"

	"github.com/coder/websocket"
)

// Bridge is the browser-leg adapter: it carries raw 16 kHz mono Int16 LE PCM in
// both directions over a WebSocket, so it works through the HTTPS proxy without
// opening UDP ports. The call core only ever sees []float32 PCM.
type Bridge struct {
	conn   *websocket.Conn
	out    chan []byte
	ctx    context.Context
	cancel context.CancelFunc
	closed atomic.Bool
	log    *slog.Logger

	// OnBrowserPCM is invoked with decoded PCM captured from the browser mic.
	OnBrowserPCM func(pcm []float32)
	// OnDisconnect fires when the browser goes away (not when Close was called).
	OnDisconnect func()
}

func NewBridge(conn *websocket.Conn, log *slog.Logger) *Bridge {
	ctx, cancel := context.WithCancel(context.Background())
	return &Bridge{conn: conn, out: make(chan []byte, 256), ctx: ctx, cancel: cancel, log: log}
}

// Run pumps audio until the socket closes.
func (b *Bridge) Run() {
	go func() {
		for {
			select {
			case <-b.ctx.Done():
				return
			case p := <-b.out:
				ctx, cancel := context.WithTimeout(b.ctx, 5*time.Second)
				err := b.conn.Write(ctx, websocket.MessageBinary, p)
				cancel()
				if err != nil {
					return
				}
			}
		}
	}()
	for {
		kind, data, err := b.conn.Read(b.ctx)
		if err != nil {
			break
		}
		if cb := b.OnBrowserPCM; cb != nil && kind == websocket.MessageBinary && len(data) > 0 {
			cb(media.PCMInt16LEToFloat32(data))
		}
	}
	if !b.closed.Load() && b.OnDisconnect != nil {
		b.log.Debug("browser audio disconnected")
		b.OnDisconnect()
	}
	b.Close()
}

// WritePCM queues audio for the browser and drops it if the browser is too slow.
func (b *Bridge) WritePCM(pcm []float32) {
	if len(pcm) == 0 || b.closed.Load() {
		return
	}
	select {
	case b.out <- media.PCMFloat32ToInt16LE(pcm):
	default:
	}
}

func (b *Bridge) Close() {
	if b.closed.Swap(true) {
		return
	}
	// The closing handshake can take seconds; do not hold up the call teardown.
	go func() {
		_ = b.conn.Close(websocket.StatusNormalClosure, "call ended")
		b.cancel()
	}()
}
