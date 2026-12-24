package main

import "testing"

func TestPairingPhone(t *testing.T) {
	for in, want := range map[string]string{
		"+55 (85) 91234-5678": "5585912345678",
		"085912345678":        "",
		"12345":               "",
		"55 85 9abc 5678":     "",
		"":                    "",
	} {
		if got := pairingPhone(in); got != want {
			t.Errorf("pairingPhone(%q) = %q, want %q", in, got, want)
		}
	}
}
