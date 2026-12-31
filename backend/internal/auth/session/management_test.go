package session

import (
	"crypto/sha256"
	"testing"
	"time"
)

func TestManagementEmailProofScopeAndExpiry(t *testing.T) {
	s := Management{purpose: ManagePasskeys, origin: "https://portal.example", proofKey: make([]byte, 32), recent: 5 * time.Minute}
	issued := time.Unix(1700000000, 123000)
	state := ManagementState{Email: "owner@example.invalid", Now: issued}
	digest := sha256.Sum256([]byte("session"))
	const user = "owner"
	proof := s.EmailProof(s.EmailTarget(digest[:], user, state.Email), issued)
	if !s.ProofExpiry(state, digest[:], user, proof).Equal(issued.Add(s.recent)) {
		t.Fatal("signed proof deadline differs from its verification window")
	}
	if !s.Verified(state, digest[:], user, proof) {
		t.Fatal("fresh management proof rejected")
	}
	otherOrigin := s
	otherOrigin.origin = "https://other.example"
	otherPurpose := s
	otherPurpose.purpose = ManageTOTP
	other := sha256.Sum256([]byte("other session"))
	if s.Verified(state, other[:], user, proof) || otherOrigin.Verified(state, digest[:], user, proof) ||
		otherPurpose.Verified(state, digest[:], user, proof) || s.Verified(state, digest[:], "other", proof) ||
		s.Verified(ManagementState{Email: "changed@example.invalid", Now: issued}, digest[:], user, proof) {
		t.Fatal("proof escaped its browser, purpose, origin, account or email")
	}
	tampered := proof[:20] + "AB" + proof[22:]
	if s.Verified(state, digest[:], user, tampered) {
		t.Fatal("tampered proof accepted")
	}
	for _, now := range []time.Time{issued.Add(-time.Microsecond), issued.Add(s.recent)} {
		state.Now = now
		if s.Verified(state, digest[:], user, proof) {
			t.Fatal("proof outside verification window accepted")
		}
	}
	state.Login = &issued
	if s.Verified(state, digest[:], user, "") {
		t.Fatal("stale email login accepted")
	}
	state.Now = issued.Add(s.recent - time.Microsecond)
	if !s.Verified(state, digest[:], user, "") {
		t.Fatal("recent email login required a second proof")
	}
}
