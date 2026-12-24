package main

import (
	"html"
	"net/http"
	"os"
	"path/filepath"
	"slices"
	"strings"
)

func (s *server) handleRecordings(w http.ResponseWriter, r *http.Request) {
	entries, _ := os.ReadDir(s.recordingsDir)
	var names []string
	for _, e := range entries {
		if strings.HasSuffix(e.Name(), ".wav") {
			names = append(names, e.Name())
		}
	}
	slices.Sort(names)
	slices.Reverse(names)
	var b strings.Builder
	b.WriteString(`<p><a href="/">← Voltar</a></p><h1>Gravações</h1><p>Data e hora em UTC, depois o número.</p><ul>`)
	for _, n := range names {
		e := html.EscapeString(n)
		b.WriteString(`<li><div>` + e + `</div><audio controls preload="none" src="/gravacoes/` + e + `"></audio><a href="/gravacoes/` + e + `" download>Baixar</a></li>`)
	}
	b.WriteString(`</ul>`)
	if len(names) == 0 {
		b.WriteString(`<p>Nenhuma gravação ainda.</p>`)
	}
	page(w, http.StatusOK, b.String())
}

func (s *server) handleRecordingFile(w http.ResponseWriter, r *http.Request) {
	name := filepath.Base(r.PathValue("name"))
	if !strings.HasSuffix(name, ".wav") || strings.HasPrefix(name, ".") {
		http.NotFound(w, r)
		return
	}
	http.ServeFile(w, r, filepath.Join(s.recordingsDir, name))
}
