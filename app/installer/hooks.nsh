!macro NSIS_HOOK_PREUNINSTALL
  ${IfNot} ${Silent}
  ${AndIf} $UpdateMode <> 1
    ClearErrors
    ExecWait '"$INSTDIR\den.exe" --uninstall' $0
    ${IfNot} ${Errors}
    ${AndIf} $0 = 2
      Abort
    ${EndIf}
  ${EndIf}
!macroend

!macro NSIS_HOOK_POSTUNINSTALL
  DeleteRegKey HKCU "Software\Classes\den"
  DeleteRegKey HKCU "Software\Classes\AppUserModelId\io.github.margarian-labs.den"
  ${If} $UpdateMode <> 1
    DeleteRegValue HKCU "Software\Microsoft\Windows\CurrentVersion\Run" "Den"
  ${EndIf}
  Delete "$LOCALAPPDATA\Den\den-toast.png"
  RMDir "$INSTDIR"
!macroend
