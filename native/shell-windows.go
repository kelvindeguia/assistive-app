//go:build windows

package main

import (
	"bytes"
	"encoding/base64"
	"errors"
	"image"
	"image/png"
	"strings"
	"syscall"
	"unsafe"
)

var (
	shell32                = syscall.NewLazyDLL("shell32.dll")
	ole32                  = syscall.NewLazyDLL("ole32.dll")
	gdi32                  = syscall.NewLazyDLL("gdi32.dll")
	createShellItem        = shell32.NewProc("SHCreateItemFromParsingName")
	createKnownShellItem   = shell32.NewProc("SHCreateItemInKnownFolder")
	createCOMObject        = ole32.NewProc("CoCreateInstance")
	getWindowPropertyStore = shell32.NewProc("SHGetPropertyStoreForWindow")
	shellExecute           = shell32.NewProc("ShellExecuteW")
	initializeCOM          = ole32.NewProc("CoInitializeEx")
	uninitializeCOM        = ole32.NewProc("CoUninitialize")
	clearVariant           = ole32.NewProc("PropVariantClear")
	getAppUserModelID      = kernel32.NewProc("GetApplicationUserModelId")
	enumChildWindows       = user32.NewProc("EnumChildWindows")
	getDC                  = user32.NewProc("GetDC")
	releaseDC              = user32.NewProc("ReleaseDC")
	getObject              = gdi32.NewProc("GetObjectW")
	getDIBits              = gdi32.NewProc("GetDIBits")
	deleteObject           = gdi32.NewProc("DeleteObject")
	imageFactoryID         = syscall.GUID{Data1: 0xbcc18b79, Data2: 0xba16, Data3: 0x442f, Data4: [8]byte{0x80, 0xc4, 0x8a, 0x59, 0xc3, 0x0c, 0x46, 0x3b}}
	propertyStoreID        = syscall.GUID{Data1: 0x886d8eeb, Data2: 0x8cf2, Data3: 0x4446, Data4: [8]byte{0x8d, 0x02, 0xcd, 0xba, 0x1d, 0xbd, 0xcf, 0x99}}
	appsFolderID           = syscall.GUID{Data1: 0x1e87508d, Data2: 0x89c2, Data3: 0x42f0, Data4: [8]byte{0x8a, 0x7e, 0x64, 0x5a, 0x0f, 0x50, 0xca, 0x58}}
	activationClassID      = syscall.GUID{Data1: 0x45ba127d, Data2: 0x10a8, Data3: 0x46ea, Data4: [8]byte{0x8a, 0xb7, 0x56, 0xea, 0x90, 0x78, 0x94, 0x3c}}
	activationManagerID    = syscall.GUID{Data1: 0x2e941141, Data2: 0x7f97, Data3: 0x4756, Data4: [8]byte{0xba, 0x1d, 0x9d, 0xec, 0xde, 0x89, 0x4a, 0x3d}}
	windowAppIDKey         = propertyKey{format: syscall.GUID{Data1: 0x9f4c2855, Data2: 0x9f79, Data3: 0x4b39, Data4: [8]byte{0xa8, 0xd0, 0xe1, 0xd4, 0x2d, 0xe1, 0xd5, 0xf3}}, id: 5}
)

type shellObject struct {
	methods *[8]uintptr
}

func (object *shellObject) release() {
	syscall.SyscallN(object.methods[2], uintptr(unsafe.Pointer(object)))
}

type propertyKey struct {
	format syscall.GUID
	id     uint32
}

type propVariant struct {
	kind uint16
	_    [6]byte
	text *[32768]uint16
	_    uintptr
}

func windowAppID(hwnd uintptr) string {
	var store *shellObject
	result, _, _ := getWindowPropertyStore.Call(hwnd, uintptr(unsafe.Pointer(&propertyStoreID)), uintptr(unsafe.Pointer(&store)))
	if int32(result) < 0 || store == nil {
		return ""
	}
	defer store.release()
	var value propVariant
	result, _, _ = syscall.SyscallN(store.methods[5], uintptr(unsafe.Pointer(store)), uintptr(unsafe.Pointer(&windowAppIDKey)), uintptr(unsafe.Pointer(&value)))
	defer clearVariant.Call(uintptr(unsafe.Pointer(&value)))
	if int32(result) < 0 || value.kind != 31 || value.text == nil {
		return ""
	}
	return syscall.UTF16ToString(value.text[:])
}

func processAppID(handle syscall.Handle) string {
	var buffer [512]uint16
	size := uint32(len(buffer))
	status, _, _ := getAppUserModelID.Call(uintptr(handle), uintptr(unsafe.Pointer(&size)), uintptr(unsafe.Pointer(&buffer[0])))
	if status != 0 {
		return ""
	}
	return syscall.UTF16ToString(buffer[:])
}

func activatePackagedApp(id string) bool {
	name, err := syscall.UTF16PtrFromString(id)
	if err != nil {
		return false
	}
	var manager *shellObject
	result, _, _ := createCOMObject.Call(uintptr(unsafe.Pointer(&activationClassID)), 0, 4,
		uintptr(unsafe.Pointer(&activationManagerID)), uintptr(unsafe.Pointer(&manager)))
	if int32(result) < 0 || manager == nil {
		return false
	}
	defer manager.release()
	var processID uint32
	result, _, _ = syscall.SyscallN(manager.methods[3], uintptr(unsafe.Pointer(manager)),
		uintptr(unsafe.Pointer(name)), 0, 0, uintptr(unsafe.Pointer(&processID)))
	return int32(result) >= 0
}

func startApp(id string) error {
	if strings.Contains(id, "!") && activatePackagedApp(id) {
		return nil
	}
	name, err := syscall.UTF16PtrFromString(appsFolderPath(id))
	if err != nil {
		return err
	}
	result, _, _ := shellExecute.Call(0, 0, uintptr(unsafe.Pointer(name)), 0, 0, 1)
	if result <= 32 {
		return errors.New("Windows could not open this Start menu app")
	}
	return nil
}

func appsFolderPath(id string) string {
	return `shell:AppsFolder\` + id
}

type bitmapObject struct {
	kind, width, height, stride int32
	planes, bitsPerPixel        uint16
	address                     uintptr
}

type bitmapInfo struct {
	size                        uint32
	width, height               int32
	planes, bitsPerPixel        uint16
	compression, imageSize      uint32
	xDensity, yDensity          int32
	colorsUsed, colorsImportant uint32
}

func iconFactory(target string) *shellObject {
	var factory *shellObject
	if strings.HasPrefix(target, "app:") {
		id := strings.TrimPrefix(target, "app:")
		name, err := syscall.UTF16PtrFromString(id)
		if err != nil {
			return nil
		}
		result, _, _ := createKnownShellItem.Call(uintptr(unsafe.Pointer(&appsFolderID)), 0, uintptr(unsafe.Pointer(name)),
			uintptr(unsafe.Pointer(&imageFactoryID)), uintptr(unsafe.Pointer(&factory)))
		if int32(result) >= 0 && factory != nil {
			return factory
		}
		target = appsFolderPath(id)
	}
	name, err := syscall.UTF16PtrFromString(target)
	if err != nil {
		return nil
	}
	result, _, _ := createShellItem.Call(uintptr(unsafe.Pointer(name)), 0,
		uintptr(unsafe.Pointer(&imageFactoryID)), uintptr(unsafe.Pointer(&factory)))
	if int32(result) < 0 {
		return nil
	}
	return factory
}

func iconFor(target string) (string, error) {
	factory := iconFactory(target)
	if factory == nil {
		return "", nil
	}
	defer factory.release()
	var bitmap uintptr
	// SIZE is passed by value as two 32-bit integers on Windows x64.
	result, _, _ := syscall.SyscallN(factory.methods[3], uintptr(unsafe.Pointer(factory)), (48<<32)|48, 4, uintptr(unsafe.Pointer(&bitmap)))
	if int32(result) < 0 || bitmap == 0 {
		return "", nil
	}
	defer deleteObject.Call(bitmap)
	var shape bitmapObject
	read, _, _ := getObject.Call(bitmap, unsafe.Sizeof(shape), uintptr(unsafe.Pointer(&shape)))
	if read == 0 || shape.width <= 0 || shape.height <= 0 || shape.width > 256 || shape.height > 256 {
		return "", nil
	}
	dc, _, _ := getDC.Call(0)
	if dc == 0 {
		return "", nil
	}
	defer releaseDC.Call(0, dc)
	pixels := image.NewRGBA(image.Rect(0, 0, int(shape.width), int(shape.height)))
	header := bitmapInfo{size: 40, width: shape.width, height: -shape.height, planes: 1, bitsPerPixel: 32}
	lines, _, _ := getDIBits.Call(dc, bitmap, 0, uintptr(shape.height), uintptr(unsafe.Pointer(&pixels.Pix[0])), uintptr(unsafe.Pointer(&header)), 0)
	if lines != uintptr(shape.height) {
		return "", nil
	}
	transparent := true
	for index := 0; index < len(pixels.Pix); index += 4 {
		pixels.Pix[index], pixels.Pix[index+2] = pixels.Pix[index+2], pixels.Pix[index]
		transparent = transparent && pixels.Pix[index+3] == 0
	}
	if transparent {
		for index := 3; index < len(pixels.Pix); index += 4 {
			pixels.Pix[index] = 255
		}
	}
	var encoded bytes.Buffer
	if err := png.Encode(&encoded, pixels); err != nil {
		return "", err
	}
	return "data:image/png;base64," + base64.StdEncoding.EncodeToString(encoded.Bytes()), nil
}
