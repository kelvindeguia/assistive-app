!include "MUI2.nsh"
!include "x64.nsh"
!include "LogicLib.nsh"

!define SettingsKey "Software\Quick Apps"
!define UninstallKey "Software\Microsoft\Windows\CurrentVersion\Uninstall\QuickApps"
!define ProductDirectory "$LOCALAPPDATA\Programs\Quick Apps"

Name "Quick Apps"
InstallDir "${ProductDirectory}"
RequestExecutionLevel user

!insertmacro MUI_PAGE_WELCOME
!insertmacro MUI_PAGE_INSTFILES
!insertmacro MUI_PAGE_FINISH
!insertmacro MUI_UNPAGE_CONFIRM
!insertmacro MUI_UNPAGE_INSTFILES
!insertmacro MUI_LANGUAGE "English"

Function .onInit
  ${IfNot} ${RunningX64}
  ${AndIfNot} ${IsNativeARM64}
    MessageBox MB_ICONSTOP "Quick Apps requires a 64-bit Windows PC." /SD IDOK
    Abort
  ${EndIf}
  StrCpy $INSTDIR "${ProductDirectory}"
  ReadRegStr $0 HKCU "${SettingsKey}" "InstallLocation"
  ${If} $0 != $INSTDIR
    IfFileExists "$INSTDIR\*.*" 0 +3
      MessageBox MB_ICONSTOP "The Quick Apps installation folder is already in use." /SD IDOK
      Abort
  ${EndIf}
FunctionEnd

!macro CheckAppClosed
  FindWindow $0 "Chrome_WidgetWin_1" "Quick Apps"
  ${If} $0 != 0
    MessageBox MB_ICONEXCLAMATION "Close Quick Apps before continuing." /SD IDOK
    Abort
  ${EndIf}
!macroend

Section "Quick Apps"
  !insertmacro CheckAppClosed
  InitPluginsDir
  SetOutPath "$INSTDIR"
  WriteRegStr HKCU "${SettingsKey}" "InstallLocation" "$INSTDIR"
  SetCompress off
  File /oname=$PLUGINSDIR\quick-apps.zip "${APP_64}"
  SetCompress auto
  CreateDirectory "$INSTDIR\stage"
  nsisunz::Unzip "$PLUGINSDIR\quick-apps.zip" "$INSTDIR\stage"
  Pop $0
  ${If} $0 != "success"
    RMDir /r "$INSTDIR\stage"
    MessageBox MB_ICONSTOP "Quick Apps could not be extracted." /SD IDOK
    Abort
  ${EndIf}

  IfFileExists "$INSTDIR\bin\Quick Apps.exe" 0 ready
    ClearErrors
    Rename "$INSTDIR\bin" "$INSTDIR\backup"
    IfErrors failed
  ready:
    ClearErrors
    Rename "$INSTDIR\stage" "$INSTDIR\bin"
    IfErrors restore
    RMDir /r "$INSTDIR\backup"

  WriteUninstaller "$INSTDIR\Uninstall Quick Apps.exe"
  CreateShortcut "$SMPROGRAMS\Quick Apps.lnk" "$INSTDIR\bin\Quick Apps.exe"

  WriteRegStr HKCU "${UninstallKey}" "DisplayName" "Quick Apps"
  WriteRegStr HKCU "${UninstallKey}" "DisplayVersion" "${VERSION}"
  WriteRegStr HKCU "${UninstallKey}" "InstallLocation" "$INSTDIR"
  WriteRegStr HKCU "${UninstallKey}" "DisplayIcon" "$INSTDIR\bin\Quick Apps.exe"
  WriteRegStr HKCU "${UninstallKey}" "UninstallString" '"$INSTDIR\Uninstall Quick Apps.exe"'
  WriteRegStr HKCU "${UninstallKey}" "QuietUninstallString" '"$INSTDIR\Uninstall Quick Apps.exe" /S'
  WriteRegDWORD HKCU "${UninstallKey}" "NoModify" 1
  WriteRegDWORD HKCU "${UninstallKey}" "NoRepair" 1
  Goto done

  restore:
    IfFileExists "$INSTDIR\backup\Quick Apps.exe" 0 failed
    Rename "$INSTDIR\backup" "$INSTDIR\bin"
  failed:
    RMDir /r "$INSTDIR\stage"
    MessageBox MB_ICONSTOP "Quick Apps could not replace its application files." /SD IDOK
    Abort
  done:
SectionEnd

Function un.onInit
  ReadRegStr $0 HKCU "${SettingsKey}" "InstallLocation"
  ${If} $0 != $INSTDIR
  ${OrIf} $INSTDIR != "${ProductDirectory}"
    Abort
  ${EndIf}
  !insertmacro CheckAppClosed
FunctionEnd

Section "Uninstall"
  RMDir /r /REBOOTOK "$INSTDIR\bin"
  RMDir /r /REBOOTOK "$INSTDIR\backup"
  RMDir /r /REBOOTOK "$INSTDIR\stage"
  Delete "$SMPROGRAMS\Quick Apps.lnk"
  DeleteRegKey HKCU "${UninstallKey}"
  DeleteRegKey HKCU "${SettingsKey}"
  Delete /REBOOTOK "$INSTDIR\Uninstall Quick Apps.exe"
  RMDir /REBOOTOK "$INSTDIR"
SectionEnd
