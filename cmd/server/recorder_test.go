package main

import (
	"encoding/binary"
	"log/slog"
	"os"
	"path/filepath"
	"testing"
)

func TestRecorderWritesBothSidesAfterAnswer(t *testing.T) {
	dir := t.TempDir()
	r := newRecorder(dir, "abc123", slog.Default())
	r.setPeer("5585999999999@s.whatsapp.net")
	r.write(sideMic, []float32{1, 1}) // before the answer: dropped
	r.write(sidePeer, []float32{0.5, 0.5, 0.5})
	r.write(sideMic, []float32{-1})
	r.close()
	r.close()

	files, _ := filepath.Glob(filepath.Join(dir, "*"))
	if len(files) != 1 {
		t.Fatalf("want only the WAV, got %v", files)
	}
	b, err := os.ReadFile(files[0])
	if err != nil {
		t.Fatal(err)
	}
	if string(b[:4]) != "RIFF" || len(b) != 44+3*4 {
		t.Fatalf("bad WAV, %d bytes", len(b))
	}
	at := func(i int) int16 { return int16(binary.LittleEndian.Uint16(b[44+i*2:])) }
	if at(0) != -32767 || at(1) != 16383 || at(2) != 0 || at(3) != 16383 {
		t.Fatalf("samples: %d %d %d %d", at(0), at(1), at(2), at(3))
	}
}

func TestRecorderUnansweredCallLeavesNoFile(t *testing.T) {
	dir := t.TempDir()
	r := newRecorder(dir, "x", slog.Default())
	r.write(sideMic, []float32{1})
	r.close()
	if files, _ := filepath.Glob(filepath.Join(dir, "*")); len(files) != 0 {
		t.Fatalf("unexpected files %v", files)
	}
}
