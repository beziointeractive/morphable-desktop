; NSIS Installer Hooks for Morphable Desktop
; Resolves file association and document icon cleanup during install and uninstall

!macro NSIS_HOOK_PREINSTALL
!macroend

!macro NSIS_HOOK_POSTINSTALL
  ; Ensure the dedicated document icon is registered in the HKCU registry for .mrp files
  ${If} ${FileExists} "$INSTDIR\icons\document.ico"
    WriteRegStr HKCU "Software\Classes\Morphable.Project.1\DefaultIcon" "" '"$INSTDIR\icons\document.ico",0'
  ${ElseIf} ${FileExists} "$INSTDIR\resources\icons\document.ico"
    WriteRegStr HKCU "Software\Classes\Morphable.Project.1\DefaultIcon" "" '"$INSTDIR\resources\icons\document.ico",0'
  ${Else}
    WriteRegStr HKCU "Software\Classes\Morphable.Project.1\DefaultIcon" "" '"$INSTDIR\Morphable.exe",0'
  ${EndIf}
!macroend

!macro NSIS_HOOK_PREUNINSTALL
  ; Cleanly release file associations and restore previous owners before files are deleted
  ${If} ${FileExists} "$INSTDIR\Morphable.exe"
    ExecWait '"$INSTDIR\Morphable.exe" --unregister-file-association'
  ${EndIf}
!macroend

!macro NSIS_HOOK_POSTUNINSTALL
  ; Delete any remaining HKCU keys so uninstallation never leaves orphaned DefaultIcon paths
  DeleteRegKey HKCU "Software\Classes\Morphable.Project.1"
  DeleteRegValue HKCU "Software\Classes\.mrp\OpenWithProgids" "Morphable.Project.1"
!macroend
