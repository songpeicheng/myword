!macro NSIS_HOOK_POSTINSTALL
  ; Ensure a crisp Desktop shortcut with MyWord's embedded Porcelain Jade app icon
  CreateShortCut "$DESKTOP\MyWord.lnk" "$INSTDIR\${MAINBINARYNAME}.exe" "" "$INSTDIR\${MAINBINARYNAME}.exe" 0 "" "" "MyWord — 极简 TXT / Markdown 记事本与桌面日历"

  ; Migrate legacy MyWord.Markdown / MyWord.Text ProgIDs only when already present
  ; on this machine (or still referenced by Windows UserChoiceLatest / UserChoice)
  ; so fresh installations are never polluted with legacy registry keys.
  Push $0
  Push $1

  ; --- Legacy ProgID: MyWord.Markdown ---
  StrCpy $1 "0"
  ClearErrors
  ReadRegStr $0 HKCU "Software\Classes\MyWord.Markdown" ""
  ${IfNot} ${Errors}
    StrCpy $1 "1"
  ${EndIf}
  ${If} $1 == "0"
    ClearErrors
    ReadRegStr $0 HKCU "Software\Classes\MyWord.Markdown\DefaultIcon" ""
    ${IfNot} ${Errors}
      StrCpy $1 "1"
    ${EndIf}
  ${EndIf}
  ${If} $1 == "0"
    ClearErrors
    ReadRegStr $0 HKCU "Software\Microsoft\Windows\CurrentVersion\Explorer\FileExts\.md\UserChoiceLatest\ProgId" "ProgId"
    ${IfNot} ${Errors}
    ${AndIf} $0 == "MyWord.Markdown"
      StrCpy $1 "1"
    ${EndIf}
  ${EndIf}
  ${If} $1 == "0"
    ClearErrors
    ReadRegStr $0 HKCU "Software\Microsoft\Windows\CurrentVersion\Explorer\FileExts\.md\UserChoice" "ProgId"
    ${IfNot} ${Errors}
    ${AndIf} $0 == "MyWord.Markdown"
      StrCpy $1 "1"
    ${EndIf}
  ${EndIf}
  ${If} $1 == "0"
    ClearErrors
    ReadRegStr $0 HKCU "Software\Microsoft\Windows\CurrentVersion\Explorer\FileExts\.markdown\UserChoiceLatest\ProgId" "ProgId"
    ${IfNot} ${Errors}
    ${AndIf} $0 == "MyWord.Markdown"
      StrCpy $1 "1"
    ${EndIf}
  ${EndIf}
  ${If} $1 == "0"
    ClearErrors
    ReadRegStr $0 HKCU "Software\Microsoft\Windows\CurrentVersion\Explorer\FileExts\.markdown\UserChoice" "ProgId"
    ${IfNot} ${Errors}
    ${AndIf} $0 == "MyWord.Markdown"
      StrCpy $1 "1"
    ${EndIf}
  ${EndIf}
  ${If} $1 == "1"
    WriteRegStr HKCU "Software\Classes\MyWord.Markdown" "" "Markdown 文档 (MyWord)"
    WriteRegStr HKCU "Software\Classes\MyWord.Markdown\DefaultIcon" "" "$\"$INSTDIR\${MAINBINARYNAME}.exe$\",0"
    WriteRegStr HKCU "Software\Classes\MyWord.Markdown\shell\open\command" "" "$\"$INSTDIR\${MAINBINARYNAME}.exe$\" $\"%1$\""
  ${EndIf}

  ; --- Legacy ProgID: MyWord.Text ---
  StrCpy $1 "0"
  ClearErrors
  ReadRegStr $0 HKCU "Software\Classes\MyWord.Text" ""
  ${IfNot} ${Errors}
    StrCpy $1 "1"
  ${EndIf}
  ${If} $1 == "0"
    ClearErrors
    ReadRegStr $0 HKCU "Software\Classes\MyWord.Text\DefaultIcon" ""
    ${IfNot} ${Errors}
      StrCpy $1 "1"
    ${EndIf}
  ${EndIf}
  ${If} $1 == "0"
    ClearErrors
    ReadRegStr $0 HKCU "Software\Microsoft\Windows\CurrentVersion\Explorer\FileExts\.txt\UserChoiceLatest\ProgId" "ProgId"
    ${IfNot} ${Errors}
    ${AndIf} $0 == "MyWord.Text"
      StrCpy $1 "1"
    ${EndIf}
  ${EndIf}
  ${If} $1 == "0"
    ClearErrors
    ReadRegStr $0 HKCU "Software\Microsoft\Windows\CurrentVersion\Explorer\FileExts\.txt\UserChoice" "ProgId"
    ${IfNot} ${Errors}
    ${AndIf} $0 == "MyWord.Text"
      StrCpy $1 "1"
    ${EndIf}
  ${EndIf}
  ${If} $1 == "1"
    WriteRegStr HKCU "Software\Classes\MyWord.Text" "" "纯文本文档 (MyWord)"
    WriteRegStr HKCU "Software\Classes\MyWord.Text\DefaultIcon" "" "$\"$INSTDIR\${MAINBINARYNAME}.exe$\",0"
    WriteRegStr HKCU "Software\Classes\MyWord.Text\shell\open\command" "" "$\"$INSTDIR\${MAINBINARYNAME}.exe$\" $\"%1$\""
  ${EndIf}

  Pop $1
  Pop $0

  ; Clean up obsolete standalone icon.ico and legacy Start Menu uninstall shortcut
  Delete "$INSTDIR\icon.ico"
  Delete "$SMPROGRAMS\MyWord\卸载 MyWord.lnk"
  ClearErrors

  ; Force Windows Shell to refresh file association and icon cache
  System::Call 'shell32::SHChangeNotify(i 0x08000000, i 0x1000, p 0, p 0)'
!macroend

!macro NSIS_HOOK_POSTUNINSTALL
  ; Preserve shortcuts and legacy ProgIDs during /UPDATE upgrades;
  ; clean them up only on non-update uninstalls.
  ; If a user selects interactive "uninstall before reinstalling",
  ; NSIS_HOOK_POSTINSTALL restores legacy ProgIDs when UserChoice still binds them.
  ${If} $UpdateMode <> 1
    Delete "$DESKTOP\MyWord.lnk"
    Delete "$SMPROGRAMS\MyWord\卸载 MyWord.lnk"
    RMDir "$SMPROGRAMS\MyWord"
    Delete "$INSTDIR\icon.ico"
    RMDir "$INSTDIR"
    DeleteRegValue HKCU "Software\Classes\.md\OpenWithProgids" "MyWord.Markdown"
    DeleteRegValue HKCU "Software\Classes\.markdown\OpenWithProgids" "MyWord.Markdown"
    DeleteRegValue HKCU "Software\Classes\.txt\OpenWithProgids" "MyWord.Text"
    DeleteRegKey HKCU "Software\Classes\MyWord.Markdown"
    DeleteRegKey HKCU "Software\Classes\MyWord.Text"
    ClearErrors
  ${EndIf}

  ; Force Windows Shell to refresh file association and icon cache
  System::Call 'shell32::SHChangeNotify(i 0x08000000, i 0x1000, p 0, p 0)'
!macroend
