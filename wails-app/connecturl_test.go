package main

import (
	"reflect"
	"strings"
	"testing"
)

func TestExtractConnectURL(t *testing.T) {
	cases := []struct {
		args     []string
		connect  string
		wantRest []string
	}{
		{nil, "", nil},
		{[]string{"-d", "/tmp/x"}, "", []string{"-d", "/tmp/x"}},
		{[]string{"--connect", "postgresql://h/db"}, "postgresql://h/db", nil},
		{[]string{"--connect=mysql://h/db", "-d", "/x"}, "mysql://h/db", []string{"-d", "/x"}},
		{[]string{"omnidb://connect?url=a", "-d", "/x"}, "omnidb://connect?url=a", []string{"-d", "/x"}},
		{[]string{"postgres://a/b", "mysql://c/d"}, "postgres://a/b", nil},
		{[]string{"-d", "C:\\data"}, "", []string{"-d", "C:\\data"}},
	}
	for _, c := range cases {
		got, rest := extractConnectURL(c.args)
		if got != c.connect || !reflect.DeepEqual(rest, c.wantRest) {
			t.Errorf("%v: got %q %v, want %q %v", c.args, got, rest, c.connect, c.wantRest)
		}
	}
}

func TestWithConnectParam(t *testing.T) {
	got := withConnectParam("http://127.0.0.1:1/omnidb_login/?user=a&token=t", "postgresql://u:p@h/d?x=1&y=2")
	if !strings.Contains(got, "&connect=postgresql%3A%2F%2Fu%3Ap%40h%2Fd%3Fx%3D1%26y%3D2") {
		t.Fatal(got)
	}
	if withConnectParam("http://x/", "") != "http://x/" {
		t.Fatal("empty connect must leave the URL alone")
	}
}

func TestDeliverScriptEscapes(t *testing.T) {
	s := deliverScript(`x");alert(1);("`)
	if strings.Contains(s, `x");alert(1)`) {
		t.Fatalf("URL not escaped: %s", s)
	}
}
