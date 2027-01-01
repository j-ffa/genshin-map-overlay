; Zusatzseite "Overlay language" im NSIS-Setup.
; Wahl landet in $INSTDIR\language.txt → resolveLanguage() in src/main.js

; Uninstaller nutzt dasselbe Skript, dort wären die Variablen unbenutzt → Fehler
!ifndef BUILD_UNINSTALLER
  Var OverlayLanguage
  Var LanguageRadioEnglish
  Var LanguageRadioGerman
!endif

!macro customPageAfterChangeDir
  Page custom OverlayLanguagePageShow OverlayLanguagePageLeave

  Function OverlayLanguagePageShow
    !insertmacro MUI_HEADER_TEXT "Overlay language" "Choose the language of the overlay and the marker names."
    nsDialogs::Create 1018
    Pop $0
    ${If} $0 == error
      Abort
    ${EndIf}

    ${NSD_CreateLabel} 0 0 100% 24u "Which language should Genshin Map Overlay use? You can change it later in the tray menu (Language / Sprache)."
    Pop $0
    ${NSD_CreateRadioButton} 10u 34u 100% 12u "English"
    Pop $LanguageRadioEnglish
    ${NSD_CreateRadioButton} 10u 50u 100% 12u "Deutsch (German)"
    Pop $LanguageRadioGerman

    ; Vorauswahl: frühere Wahl > deutsches Windows (Sprach-ID 7) > Englisch
    System::Call 'kernel32::GetUserDefaultUILanguage() i .r1'
    IntOp $1 $1 & 0x3FF
    StrCpy $2 "en"
    ${If} $OverlayLanguage == "de"
      StrCpy $2 "de"
    ${ElseIf} $OverlayLanguage == ""
    ${AndIf} $1 == 7
      StrCpy $2 "de"
    ${EndIf}
    ${If} $2 == "de"
      ${NSD_Check} $LanguageRadioGerman
    ${Else}
      ${NSD_Check} $LanguageRadioEnglish
    ${EndIf}

    nsDialogs::Show
  FunctionEnd

  Function OverlayLanguagePageLeave
    ${NSD_GetState} $LanguageRadioGerman $0
    ${If} $0 == ${BST_CHECKED}
      StrCpy $OverlayLanguage "de"
    ${Else}
      StrCpy $OverlayLanguage "en"
    ${EndIf}
  FunctionEnd
!macroend

; Nur pro Benutzer installieren. electron-builder zeigt sonst die Seite "Für alle Benutzer / nur für mich" und
; fragt bei "Für alle" per UAC nach Administratorrechten. Diese Seite entfällt: customInstallMode wird in der Seite
; (Installer und Uninstaller) ausgewertet und erzwingt die Installation für den aktuellen Benutzer.
!macro customInstallMode
  StrCpy $isForceCurrentInstall "1"
!macroend

; Läuft am Ende von .onInit, direkt nach initMultiUser. Gibt es nur eine Installation "für alle Benutzer" (z. B. vom
; Original, gleiche appId), würde electron-builder sie sonst per UAC erneuern, auch bei stillem Lauf. Wir ersetzen sie
; nicht, sondern fragen vorher; eine vorhandene Installation des aktuellen Benutzers wird wie bisher an Ort und Stelle
; aktualisiert (ohne Frage).
!macro customInit
  ${If} $hasPerMachineInstallation == "1"
  ${AndIf} $hasPerUserInstallation == "0"
    MessageBox MB_YESNO|MB_ICONEXCLAMATION|MB_DEFBUTTON2 "Genshin Map Overlay is already installed for all users of this PC:$\r$\n$\r$\n$perMachineInstallationFolder$\r$\n$\r$\nThis installer only installs for your own Windows account and does not replace that copy, so you would have two. Your profiles and found markers are not in the program folder (they are in %APPDATA%\Genshin Map Overlay) and are shared by both.$\r$\n$\r$\nBetter: click No, remove the all-users copy under Windows Settings > Apps, then run this installer again.$\r$\n$\r$\nInstall for your account anyway?" /SD IDNO IDYES +3
      SetErrorLevel 3
      Quit
  ${EndIf}
  ; Pro Benutzer, nie per UAC: Modus und Zielordner des aktuellen Benutzers (vorhandener Ordner oder Standard)
  StrCpy $hasPerMachineInstallation "0"
  !insertmacro setInstallModePerUser
!macroend

!macro customInstall
  ; Stille Installation/Update überspringt die Seite → Windows-Sprache
  ${If} $OverlayLanguage != ""
    FileOpen $0 "$INSTDIR\language.txt" w
    FileWrite $0 $OverlayLanguage
    FileClose $0
  ${EndIf}
!macroend
