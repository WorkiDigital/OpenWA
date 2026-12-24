package main

import (
	"bufio"
	"encoding/binary"
	"io"
	"log/slog"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"time"
)

const (
	recRate = 16000
	// recSlack is how far a side may lag the clock before the gap is filled with silence.
	recSlack = recRate / 4
)

// recorder keeps both sides of one call on disk and writes a stereo WAV when the
// call ends: left is the operator's microphone, right is the person called.
type recorder struct {
	mu     sync.Mutex
	dir    string
	name   string
	log    *slog.Logger
	start  time.Time
	sides  [2]*recSide
	closed bool
}

type recSide struct {
	f       *os.File
	w       *bufio.Writer
	samples int64
}

const (
	sideMic  = 0
	sidePeer = 1
)

func newRecorder(dir, callID string, log *slog.Logger) *recorder {
	return &recorder{dir: dir, name: safeName(callID), log: log}
}

func safeName(s string) string {
	return strings.Map(func(r rune) rune {
		if r >= 'a' && r <= 'z' || r >= 'A' && r <= 'Z' || r >= '0' && r <= '9' || r == '-' {
			return r
		}
		return -1
	}, s)
}

// setPeer adds the other party's number to the file name.
func (r *recorder) setPeer(peer string) {
	if r == nil {
		return
	}
	r.mu.Lock()
	defer r.mu.Unlock()
	user, _, _ := strings.Cut(peer, "@")
	if user != "" && !strings.Contains(r.name, "_") {
		r.name = safeName(user) + "_" + r.name
	}
}

// activate starts the clock. Audio before the call is answered is not kept.
func (r *recorder) activate() {
	if r == nil {
		return
	}
	r.mu.Lock()
	defer r.mu.Unlock()
	r.activateLocked()
}

func (r *recorder) activateLocked() {
	if r.closed || !r.start.IsZero() {
		return
	}
	if err := os.MkdirAll(r.dir, 0o700); err != nil {
		r.log.Error("recording: cannot create directory", "err", err)
		return
	}
	for i := range r.sides {
		f, err := os.CreateTemp(r.dir, ".part-*.pcm")
		if err != nil {
			r.log.Error("recording: cannot create file", "err", err)
			return
		}
		r.sides[i] = &recSide{f: f, w: bufio.NewWriter(f)}
	}
	r.start = time.Now()
}

func (r *recorder) write(side int, pcm []float32) {
	if r == nil || len(pcm) == 0 {
		return
	}
	r.mu.Lock()
	defer r.mu.Unlock()
	if side == sidePeer {
		r.activateLocked()
	}
	s := r.sides[side]
	if r.closed || r.start.IsZero() || s == nil {
		return
	}
	expected := int64(time.Since(r.start).Seconds()*recRate) - int64(len(pcm))
	if gap := expected - s.samples; gap > recSlack {
		_, _ = s.w.Write(make([]byte, gap*2))
		s.samples += gap
	}
	var b [2]byte
	for _, v := range pcm {
		v = max(-1, min(1, v))
		binary.LittleEndian.PutUint16(b[:], uint16(int16(v*32767)))
		_, _ = s.w.Write(b[:])
	}
	s.samples += int64(len(pcm))
}

// close writes the WAV file and removes the temporary ones. It is safe to call twice.
func (r *recorder) close() {
	if r == nil {
		return
	}
	r.mu.Lock()
	defer r.mu.Unlock()
	if r.closed {
		return
	}
	r.closed = true
	if r.start.IsZero() || r.sides[sideMic] == nil || r.sides[sidePeer] == nil {
		return
	}
	defer func() {
		for _, s := range r.sides {
			_ = s.f.Close()
			_ = os.Remove(s.f.Name())
		}
	}()
	total := max(r.sides[sideMic].samples, r.sides[sidePeer].samples)
	if total == 0 {
		return
	}
	path := filepath.Join(r.dir, r.start.UTC().Format("20060102-150405")+"_"+r.name+".wav")
	if err := writeStereoWAV(path, total, r.sides); err != nil {
		r.log.Error("recording: cannot write WAV", "err", err)
		return
	}
	r.log.Info("recording saved", "file", filepath.Base(path), "seconds", total/recRate)
}

func writeStereoWAV(path string, frames int64, sides [2]*recSide) error {
	var in [2]*bufio.Reader
	for i, s := range sides {
		if err := s.w.Flush(); err != nil {
			return err
		}
		if _, err := s.f.Seek(0, io.SeekStart); err != nil {
			return err
		}
		in[i] = bufio.NewReader(s.f)
	}
	out, err := os.OpenFile(path, os.O_CREATE|os.O_WRONLY|os.O_TRUNC, 0o600)
	if err != nil {
		return err
	}
	defer out.Close()
	w := bufio.NewWriter(out)
	data := uint32(frames * 4)
	_, _ = w.WriteString("RIFF")
	_ = binary.Write(w, binary.LittleEndian, 36+data)
	_, _ = w.WriteString("WAVEfmt ")
	for _, v := range []any{uint32(16), uint16(1), uint16(2), uint32(recRate), uint32(recRate * 4), uint16(4), uint16(16)} {
		_ = binary.Write(w, binary.LittleEndian, v)
	}
	_, _ = w.WriteString("data")
	_ = binary.Write(w, binary.LittleEndian, data)
	var frame [4]byte
	for range frames {
		clear(frame[:])
		for i := range in {
			// A side that ended early stays silent.
			_, _ = io.ReadFull(in[i], frame[i*2:i*2+2])
		}
		if _, err := w.Write(frame[:]); err != nil {
			return err
		}
	}
	if err := w.Flush(); err != nil {
		return err
	}
	return out.Close()
}
