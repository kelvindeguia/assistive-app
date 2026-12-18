//go:build windows

package main

import (
	"errors"
	"runtime"
	"unsafe"
)

var (
	sendInput       = user32.NewProc("SendInput")
	lockWorkStation = user32.NewProc("LockWorkStation")
)

const (
	vkShift      uint16 = 0x10
	vkLeftWin    uint16 = 0x5b
	vkMute       uint16 = 0xad
	vkVolumeDown uint16 = 0xae
	vkVolumeUp   uint16 = 0xaf
	vkNextTrack  uint16 = 0xb0
	vkPlayPause  uint16 = 0xb3

	keyboardInputType = 1
	extendedKeyFlag   = 1
	keyUpFlag         = 2
)

// Windows x64 INPUT with its KEYBDINPUT variant and padding for the union.
type keyboardInput struct {
	kind       uint32
	_          uint32
	virtualKey uint16
	scanCode   uint16
	flags      uint32
	time       uint32
	_          uint32
	extraInfo  uintptr
	_          uint64
}

func inputEvent(key uint16, up bool) keyboardInput {
	var flags uint32
	if key == vkLeftWin || (key >= vkMute && key <= vkPlayPause) {
		flags |= extendedKeyFlag
	}
	if up {
		flags |= keyUpFlag
	}
	return keyboardInput{kind: keyboardInputType, virtualKey: key, flags: flags}
}

func sendKeys(keys ...uint16) error {
	events := make([]keyboardInput, 0, len(keys)*2)
	for _, key := range keys {
		events = append(events, inputEvent(key, false))
	}
	for index := len(keys) - 1; index >= 0; index-- {
		events = append(events, inputEvent(keys[index], true))
	}
	size := unsafe.Sizeof(events[0])
	sent, _, _ := sendInput.Call(uintptr(len(events)), uintptr(unsafe.Pointer(&events[0])), size)
	if sent != uintptr(len(events)) {
		if sent > 0 {
			remaining := events[max(int(sent), len(keys)):]
			sendInput.Call(uintptr(len(remaining)), uintptr(unsafe.Pointer(&remaining[0])), size)
		}
		runtime.KeepAlive(events)
		return errors.New("Windows could not send this keyboard shortcut")
	}
	runtime.KeepAlive(events)
	return nil
}

func runQuickAction(action string) error {
	switch action {
	case "screenshot":
		return sendKeys(vkLeftWin, vkShift, 'S')
	case "record":
		return sendKeys(vkLeftWin, vkShift, 'R')
	case "game-bar":
		return sendKeys(vkLeftWin, 'G')
	case "lock":
		ok, _, _ := lockWorkStation.Call()
		if ok == 0 {
			return errors.New("Windows could not lock the session")
		}
		return nil
	case "volume-up":
		return sendKeys(vkVolumeUp)
	case "volume-down":
		return sendKeys(vkVolumeDown)
	case "mute":
		return sendKeys(vkMute)
	case "play-pause":
		return sendKeys(vkPlayPause)
	case "next-track":
		return sendKeys(vkNextTrack)
	default:
		return errors.New("Unknown quick action")
	}
}
