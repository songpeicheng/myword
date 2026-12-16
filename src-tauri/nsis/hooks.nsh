!macro NSIS_HOOK_POSTINSTALL
  ; Ensure a crisp Desktop shortcut with MyWord's embedded minimalist line-art icon
  CreateShortCut "$DESKTOP\MyWord.lnk" "$INSTDIR\${MAINBINARYNAME}.exe" "" "$INSTDIR\${MAINBINARYNAME}.exe" 0 "" "" "MyWord — 极简 TXT / Markdown 记事本与桌面日历"
!macroend

!macro NSIS_HOOK_POSTUNINSTALL
  Delete "$DESKTOP\MyWord.lnk"
!macroend
