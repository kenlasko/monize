; Replaces electron-builder's extractUsing7za (extractAppPackage.nsh in its
; NSIS template). build/installer.nsh includes this file from inside the
; install section, which is after the template has defined its own macro and
; before it uses it.
;
; The template unpacks the application into the installer's temp folder and
; then copies it to the installation folder, so every file is written, and
; scanned by Windows Defender, twice. By this point the old version is gone
; and no Monize is running, so there is nothing for that copy to protect: this
; unpacks straight into the installation folder.
;
; The template detects no failed extraction. This one compares what is on disk
; with the size electron-builder recorded, so a full disk or a file held by a
; virus scanner is a message with a Retry, not an application with missing
; files. MONIZE_PARTIAL_FILE marks the folder until the check has passed, so
; that Setup can be run again on what an interrupted run left
; (MonizeInstDirProblem).
;
; src/packaging.spec.ts holds the template's macro to the text this was
; written against: when an electron-builder upgrade changes it, read the new
; one and update both.
!macroundef extractUsing7za
!macro extractUsing7za FILE
  FileOpen $R0 "$INSTDIR\${MONIZE_PARTIAL_FILE}" w
  FileClose $R0

  StrCpy $R3 0
  monize_extract:
    IntOp $R3 $R3 + 1
    SetOutPath $INSTDIR
    Nsis7z::Extract "${FILE}"
    ; In KB, rounded down; the define is rounded up, hence the + 1. Setup's
    ; own files in the folder only add to it.
    ${GetSize} "$INSTDIR" "/S=0K" $R0 $R1 $R2
    IntOp $R0 $R0 + 1
    ${If} $R0 < ${APP_64_UNPACKED_SIZE}
    ${OrIfNot} ${FileExists} "$INSTDIR\${APP_EXECUTABLE_FILENAME}"
      ; A scanner usually lets go of a file within seconds, so a few tries
      ; come before the question, as in the template.
      ${If} $R3 < ${MONIZE_EXTRACT_TRIES}
        Sleep 1000
        Goto monize_extract
      ${EndIf}
      MessageBox MB_RETRYCANCEL|MB_ICONEXCLAMATION "${MONIZE_TXT_INCOMPLETE}" /SD IDCANCEL IDRETRY monize_extract
      SetErrorLevel 2
      Quit
    ${EndIf}

  Delete "$INSTDIR\${MONIZE_PARTIAL_FILE}"
  ClearErrors
!macroend
