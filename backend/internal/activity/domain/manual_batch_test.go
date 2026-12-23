package domain

import (
	"errors"
	"slices"
	"strings"
	"testing"
)

func TestBindAttendanceOverrideBatch(t *testing.T) {
	actID := "fcaa5388-329b-41eb-896f-e74a8e264781"
	cpID := "4fe18efc-9765-4def-a9a9-ca6a6f016c85"
	u1 := "abacdefa-bacd-4def-8ace-abcdefabcdef"
	u2 := "bcdefabc-dabc-4efa-8bcd-bcdefabcdefa"
	lateFalse, lateTrue := false, true
	regFalse, regTrue := false, true

	ids, ok := CanonicalUUIDBatch([]string{strings.ToUpper(u2), u1, u2}, MaxManualCheckInBatch)
	if !ok || !slices.Equal(ids, []string{u1, u2}) {
		t.Fatalf("CanonicalUUIDBatch unexpected result: ids=%v ok=%v", ids, ok)
	}
	if _, ok := CanonicalUUIDBatch(nil, MaxManualCheckInBatch); ok {
		t.Fatal("expected empty batch to fail")
	}

	b1, err := BindAttendanceOverrideBatch(actID, cpID, []string{u2, u1, u2}, &lateFalse, &regTrue, "Batch check-in")
	if err != nil {
		t.Fatalf("BindAttendanceOverrideBatch: %v", err)
	}
	b2, err := BindAttendanceOverrideBatch(actID, cpID, []string{u1, strings.ToUpper(u2)}, &lateFalse, &regTrue, "Batch check-in")
	if err != nil || b1 != b2 {
		t.Fatalf("expected deterministic batch digest across order/case/duplicates: b1=%s b2=%s err=%v", b1, b2, err)
	}
	other, err := BindAttendanceOverrideBatch(actID, cpID, []string{u2}, &lateFalse, &regTrue, "Batch check-in:"+u1)
	if err != nil || other == b1 {
		t.Fatalf("reason and user list must be bound independently: %v", err)
	}
	bLate, err := BindAttendanceOverrideBatch(actID, cpID, []string{u1, u2}, &lateTrue, &regTrue, "Batch check-in")
	if err != nil || bLate == b1 {
		t.Fatalf("expected isLate to change batch digest")
	}
	bNoReg, err := BindAttendanceOverrideBatch(actID, cpID, []string{u1, u2}, &lateFalse, &regFalse, "Batch check-in")
	if err != nil || bNoReg == b1 {
		t.Fatalf("expected register to change batch digest")
	}
	if _, err := BindAttendanceOverrideBatch(actID, cpID, []string{u1}, nil, &regFalse, "Batch check-in"); !errors.Is(err, ErrInvalid) {
		t.Fatalf("expected nil isLate to fail with ErrInvalid, got %v", err)
	}
	tooMany := make([]string, MaxManualCheckInBatch+1)
	for i := range tooMany {
		tooMany[i] = u1
	}
	if _, err := BindAttendanceOverrideBatch(actID, cpID, tooMany, &lateFalse, &regFalse, "Too many"); !errors.Is(err, ErrInvalid) {
		t.Fatalf("expected oversized batch to fail with ErrInvalid, got %v", err)
	}
}
