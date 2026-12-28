; [LEGACY / ARCHIVAL SCRIPT]
; MyWord standalone Windows Installer Script (NSIS Unicode + Modern UI 2)
; NOTE: Production releases are built via Tauri's bundled NSIS pipeline
; (configured in src-tauri/tauri.conf.json + src-tauri/nsis/hooks.nsh).
; This legacy script is kept only for historical reference and has been
; updated to use the embedded executable icon instead of a standalone icon.ico.
Unicode True
SetCompressor /SOLID lzma

!include "MUI2.nsh"
!include "FileFunc.nsh"

!define APP_NAME "MyWord"
!define APP_VERSION "0.2.0"
!define APP_PUBLISHER "MyWord"
!define APP_EXE "MyWord.exe"
!define UNINSTALL_REG_KEY "Software\Microsoft\Windows\CurrentVersion\Uninstall\MyWord"

Name "${APP_NAME} ${APP_VERSION}"
OutFile "..\..\release\MyWord_${APP_VERSION}_x64-setup.exe"
InstallDir "$LOCALAPPDATA\MyWord"
InstallDirRegKey HKCU "${UNINSTALL_REG_KEY}" "InstallLocation"
RequestExecutionLevel user
ShowInstDetails show
ShowUninstDetails show

; Branding & Porcelain Jade Icon Assets
!define MUI_ABORTWARNING
!define MUI_ICON "..\icons\icon.ico"
!define MUI_UNICON "..\icons\icon.ico"
!define MUI_HEADERIMAGE
!define MUI_HEADERIMAGE_RIGHT
!define MUI_HEADERIMAGE_BITMAP "..\icons\nsis-header.bmp"
!define MUI_HEADERIMAGE_UNBITMAP "..\icons\nsis-header.bmp"
!define MUI_WELCOMEFINISHPAGE_BITMAP "..\icons\nsis-sidebar.bmp"
!define MUI_UNWELCOMEFINISHPAGE_BITMAP "..\icons\nsis-sidebar.bmp"

!define MUI_WELCOMEPAGE_TITLE "欢迎安装 MyWord"
!define MUI_WELCOMEPAGE_TEXT "MyWord 是一款温润极简、零弹窗快存的本地 TXT 与 Markdown 记事本，内置桌面毛玻璃日历与待办挂件。$\r$\n$\r$\n点击「下一步」继续安装。"
!define MUI_FINISHPAGE_RUN "$INSTDIR\${APP_EXE}"
!define MUI_FINISHPAGE_RUN_TEXT "立即启动 MyWord"

; Installer Pages
!insertmacro MUI_PAGE_WELCOME
!insertmacro MUI_PAGE_COMPONENTS
!insertmacro MUI_PAGE_DIRECTORY
!insertmacro MUI_PAGE_INSTFILES
!insertmacro MUI_PAGE_FINISH

; Uninstaller Pages
!insertmacro MUI_UNPAGE_CONFIRM
!insertmacro MUI_UNPAGE_INSTFILES
!insertmacro MUI_UNPAGE_FINISH

; Simplified Chinese Language
!insertmacro MUI_LANGUAGE "SimpChinese"

Section "MyWord 主程序（必选）" SecCore
  SectionIn RO
  SetOutPath "$INSTDIR"

  ; Close running instance gracefully if upgrading
  nsExec::ExecToStack 'taskkill /IM "${APP_EXE}" /F'

  File "..\..\release\staging\MyWord.exe"
  File "..\..\release\staging\WebView2Loader.dll"
  ; Remove any stale standalone icon.ico left by older installers
  Delete "$INSTDIR\icon.ico"

  ; Start Menu Shortcuts
  CreateDirectory "$SMPROGRAMS\${APP_NAME}"
  CreateShortCut "$SMPROGRAMS\${APP_NAME}\${APP_NAME}.lnk" "$INSTDIR\${APP_EXE}" "" "$INSTDIR\${APP_EXE}" 0 "" "" "MyWord — 极简 TXT / Markdown 记事本与桌面日历"
  CreateShortCut "$SMPROGRAMS\${APP_NAME}\卸载 ${APP_NAME}.lnk" "$INSTDIR\Uninstall.exe" "" "$INSTDIR\${APP_EXE}" 0

  ; Write Uninstaller & Add/Remove Programs Metadata
  WriteUninstaller "$INSTDIR\Uninstall.exe"
  WriteRegStr HKCU "${UNINSTALL_REG_KEY}" "DisplayName" "${APP_NAME} — TXT / Markdown 记事本"
  WriteRegStr HKCU "${UNINSTALL_REG_KEY}" "DisplayVersion" "${APP_VERSION}"
  WriteRegStr HKCU "${UNINSTALL_REG_KEY}" "Publisher" "${APP_PUBLISHER}"
  WriteRegStr HKCU "${UNINSTALL_REG_KEY}" "DisplayIcon" '"$INSTDIR\${APP_EXE}",0'
  WriteRegStr HKCU "${UNINSTALL_REG_KEY}" "InstallLocation" "$INSTDIR"
  WriteRegStr HKCU "${UNINSTALL_REG_KEY}" "UninstallString" '"$INSTDIR\Uninstall.exe"'
  WriteRegDWORD HKCU "${UNINSTALL_REG_KEY}" "NoModify" 1
  WriteRegDWORD HKCU "${UNINSTALL_REG_KEY}" "NoRepair" 1

  ${GetSize} "$INSTDIR" "/S=0K" $0 $1 $2
  IntFmt $0 "0x%08X" $0
  WriteRegDWORD HKCU "${UNINSTALL_REG_KEY}" "EstimatedSize" "$0"
SectionEnd

Section "创建桌面快捷方式" SecDesktopShortcut
  CreateShortCut "$DESKTOP\${APP_NAME}.lnk" "$INSTDIR\${APP_EXE}" "" "$INSTDIR\${APP_EXE}" 0 "" "" "MyWord — 极简 TXT / Markdown 记事本与桌面日历"
SectionEnd

Section "注册 .md / .txt 文件关联" SecFileAssoc
  ; Register MyWord ProgIDs in HKCU (no admin required)
  WriteRegStr HKCU "Software\Classes\MyWord.Markdown" "" "Markdown 文档 (MyWord)"
  WriteRegStr HKCU "Software\Classes\MyWord.Markdown\DefaultIcon" "" '"$INSTDIR\${APP_EXE}",0'
  WriteRegStr HKCU "Software\Classes\MyWord.Markdown\shell\open\command" "" '"$INSTDIR\${APP_EXE}" "%1"'

  WriteRegStr HKCU "Software\Classes\MyWord.Text" "" "纯文本文档 (MyWord)"
  WriteRegStr HKCU "Software\Classes\MyWord.Text\DefaultIcon" "" '"$INSTDIR\${APP_EXE}",0'
  WriteRegStr HKCU "Software\Classes\MyWord.Text\shell\open\command" "" '"$INSTDIR\${APP_EXE}" "%1"'

  ; Register OpenWithProgids so Windows preserves user choice & lists MyWord cleanly
  WriteRegStr HKCU "Software\Classes\.md\OpenWithProgids" "MyWord.Markdown" ""
  WriteRegStr HKCU "Software\Classes\.markdown\OpenWithProgids" "MyWord.Markdown" ""
  WriteRegStr HKCU "Software\Classes\.txt\OpenWithProgids" "MyWord.Text" ""

  ; Notify Explorer shell to refresh icon & association cache
  System::Call 'shell32::SHChangeNotify(i 0x08000000, i 0x1000, p 0, p 0)'
SectionEnd

; Component descriptions
!insertmacro MUI_FUNCTION_DESCRIPTION_BEGIN
  !insertmacro MUI_DESCRIPTION_TEXT ${SecCore} "安装 MyWord 主程序、桌面毛玻璃日历挂件以及开始菜单快捷方式。"
  !insertmacro MUI_DESCRIPTION_TEXT ${SecDesktopShortcut} "在桌面创建 MyWord 快捷方式。"
  !insertmacro MUI_DESCRIPTION_TEXT ${SecFileAssoc} "将 MyWord 注册为 .md / .markdown / .txt 文件的推荐打开方式。"
!insertmacro MUI_FUNCTION_DESCRIPTION_END

Section "Uninstall"
  nsExec::ExecToStack 'taskkill /IM "${APP_EXE}" /F'

  Delete "$INSTDIR\${APP_EXE}"
  Delete "$INSTDIR\WebView2Loader.dll"
  Delete "$INSTDIR\icon.ico"
  Delete "$INSTDIR\Uninstall.exe"
  RMDir "$INSTDIR"

  Delete "$DESKTOP\${APP_NAME}.lnk"
  Delete "$SMPROGRAMS\${APP_NAME}\${APP_NAME}.lnk"
  Delete "$SMPROGRAMS\${APP_NAME}\卸载 ${APP_NAME}.lnk"
  RMDir "$SMPROGRAMS\${APP_NAME}"

  DeleteRegKey HKCU "${UNINSTALL_REG_KEY}"
  DeleteRegValue HKCU "Software\Microsoft\Windows\CurrentVersion\Run" "MyWord"
  DeleteRegValue HKCU "Software\Classes\.md\OpenWithProgids" "MyWord.Markdown"
  DeleteRegValue HKCU "Software\Classes\.markdown\OpenWithProgids" "MyWord.Markdown"
  DeleteRegValue HKCU "Software\Classes\.txt\OpenWithProgids" "MyWord.Text"
  DeleteRegKey HKCU "Software\Classes\MyWord.Markdown"
  DeleteRegKey HKCU "Software\Classes\MyWord.Text"

  System::Call 'shell32::SHChangeNotify(i 0x08000000, i 0x1000, p 0, p 0)'
SectionEnd
