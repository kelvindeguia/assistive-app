//go:build windows

package main

import (
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"runtime"
	"strings"
	"syscall"
	"unsafe"
)

var (
	user32                   = syscall.NewLazyDLL("user32.dll")
	kernel32                 = syscall.NewLazyDLL("kernel32.dll")
	enumWindows              = user32.NewProc("EnumWindows")
	isWindowVisible          = user32.NewProc("IsWindowVisible")
	getWindowTextLength      = user32.NewProc("GetWindowTextLengthW")
	getWindowThreadProcessID = user32.NewProc("GetWindowThreadProcessId")
	getWindow                = user32.NewProc("GetWindow")
	isIconic                 = user32.NewProc("IsIconic")
	showWindowAsync          = user32.NewProc("ShowWindowAsync")
	setForegroundWindow      = user32.NewProc("SetForegroundWindow")
	postMessage              = user32.NewProc("PostMessageW")
	openProcess              = kernel32.NewProc("OpenProcess")
	queryFullProcessImage    = kernel32.NewProc("QueryFullProcessImageNameW")
)

const (
	processQueryLimitedInformation = 0x1000
	getOwner                       = 4
	restoreWindow                  = 9
	closeMessage                   = 0x0010
)

type desktopWindow struct {
	handle    uintptr
	processID uint32
	process   processIdentity
	appID     string
}

type processIdentity struct {
	executable string
	appID      string
}

func identifyProcess(processID uint32) processIdentity {
	handle, _, _ := openProcess.Call(processQueryLimitedInformation, 0, uintptr(processID))
	if handle == 0 {
		return processIdentity{}
	}
	defer syscall.CloseHandle(syscall.Handle(handle))

	buffer := make([]uint16, 32768)
	size := uint32(len(buffer))
	ok, _, _ := queryFullProcessImage.Call(handle, 0, uintptr(unsafe.Pointer(&buffer[0])), uintptr(unsafe.Pointer(&size)))
	runtime.KeepAlive(buffer)
	if ok == 0 {
		return processIdentity{}
	}
	return processIdentity{syscall.UTF16ToString(buffer[:size]), processAppID(syscall.Handle(handle))}
}

func windowProcessID(handle uintptr) uint32 {
	var processID uint32
	getWindowThreadProcessID.Call(handle, uintptr(unsafe.Pointer(&processID)))
	return processID
}

func desktopWindows() []desktopWindow {
	var windows []desktopWindow
	processes := make(map[uint32]processIdentity)
	identity := func(pid uint32) processIdentity {
		if process, cached := processes[pid]; cached {
			return process
		}
		process := identifyProcess(pid)
		processes[pid] = process
		return process
	}
	var childAppID string
	childCallback := syscall.NewCallback(func(handle, _ uintptr) uintptr {
		childAppID = identity(windowProcessID(handle)).appID
		if childAppID != "" {
			return 0
		}
		return 1
	})
	callback := syscall.NewCallback(func(handle, _ uintptr) uintptr {
		visible, _, _ := isWindowVisible.Call(handle)
		titleLength, _, _ := getWindowTextLength.Call(handle)
		owner, _, _ := getWindow.Call(handle, getOwner)
		if visible == 0 || titleLength == 0 || owner != 0 {
			return 1
		}

		processID := windowProcessID(handle)
		process := identity(processID)
		appID := windowAppID(handle)
		if appID == "" {
			appID = process.appID
		}
		if appID == "" && strings.EqualFold(filepath.Base(process.executable), "ApplicationFrameHost.exe") {
			childAppID = ""
			enumChildWindows.Call(handle, childCallback, 0)
			appID = childAppID
		}
		if process.executable != "" || appID != "" {
			windows = append(windows, desktopWindow{handle, processID, process, appID})
		}
		return 1
	})
	enumWindows.Call(callback, 0)
	return windows
}

func normalized(path string) string {
	return filepath.Clean(strings.TrimPrefix(path, `\\?\`))
}

func (window desktopWindow) matches(target string) bool {
	if strings.HasPrefix(target, "app:") {
		id := strings.TrimPrefix(target, "app:")
		return strings.EqualFold(window.appID, id) || strings.EqualFold(window.process.appID, id)
	}
	return strings.EqualFold(normalized(window.process.executable), normalized(target))
}

func run() (any, error) {
	if len(os.Args) == 3 {
		switch os.Args[1] {
		case "quick-action":
			err := runQuickAction(os.Args[2])
			return err == nil, err
		case "icon":
			return iconFor(os.Args[2])
		case "launch":
			err := startApp(os.Args[2])
			return err == nil, err
		}
	}
	if len(os.Args) == 2 && os.Args[1] == "list" {
		executables := make([]string, 0)
		seen := make(map[string]bool)
		for _, window := range desktopWindows() {
			identities := []string{window.process.executable}
			for _, id := range []string{window.appID, window.process.appID} {
				if id != "" {
					identities = append(identities, "app:"+id)
				}
			}
			for _, target := range identities {
				if target == "" || seen[strings.ToLower(target)] {
					continue
				}
				executables = append(executables, target)
				seen[strings.ToLower(target)] = true
			}
		}
		return executables, nil
	}
	if len(os.Args) != 3 || (os.Args[1] != "focus" && os.Args[1] != "close") {
		return nil, errors.New("Expected list, focus, or close")
	}
	for _, window := range desktopWindows() {
		if !window.matches(os.Args[2]) ||
			windowProcessID(window.handle) != window.processID {
			continue
		}

		if os.Args[1] == "close" {
			ok, _, _ := postMessage.Call(window.handle, closeMessage, 0, 0)
			if ok == 0 {
				return nil, errors.New("Windows refused to close this window")
			}
			return true, nil
		}
		minimized, _, _ := isIconic.Call(window.handle)
		if minimized != 0 {
			showWindowAsync.Call(window.handle, restoreWindow)
		}
		ok, _, _ := setForegroundWindow.Call(window.handle)
		if ok == 0 {
			return nil, errors.New("Windows refused to switch to this window")
		}
		return true, nil
	}
	return false, nil
}

func main() {
	runtime.LockOSThread()
	result, _, _ := initializeCOM.Call(0, 2)
	if int32(result) >= 0 {
		defer uninitializeCOM.Call()
	}
	response, err := run()
	if err != nil {
		fmt.Fprintln(os.Stderr, err)
		os.Exit(1)
	}
	if err := json.NewEncoder(os.Stdout).Encode(response); err != nil {
		fmt.Fprintln(os.Stderr, err)
		os.Exit(1)
	}
}
