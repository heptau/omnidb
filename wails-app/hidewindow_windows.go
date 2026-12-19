//go:build windows

package main

import (
	"os/exec"
	"syscall"
)

// hideConsoleWindow stops Windows from opening a console window for the
// omnidb-server child (a console-subsystem exe). Without it, closing that
// window kills the server while the GUI keeps running.
func hideConsoleWindow(cmd *exec.Cmd) {
	cmd.SysProcAttr = &syscall.SysProcAttr{
		HideWindow:    true,
		CreationFlags: 0x08000000, // CREATE_NO_WINDOW
	}
}
