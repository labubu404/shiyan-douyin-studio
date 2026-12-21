Unicode true
RequestExecutionLevel user
ManifestDPIAware true
SetCompressor zlib
CRCCheck force
Name "拾言 v1.1.1 更新版"
Caption "拾言 v1.1.1 更新版"
OutFile "${OUT}"
InstallDir "$LOCALAPPDATA\Programs\Shiyan"
ShowInstDetails nevershow
ShowUninstDetails nevershow
AutoCloseWindow true
BrandingText "拾言   /   Windows x64    1.1.1"
VIProductVersion "1.1.1.0"
VIAddVersionKey "ProductName" "拾言"
VIAddVersionKey "FileDescription" "拾言 v1.1.1 更新版 · 离线安装"
VIAddVersionKey "FileVersion" "1.1.1"
VIAddVersionKey "ProductVersion" "1.1.1"
VIAddVersionKey "LegalCopyright" "拾言及各开源组件作者"
!include "MUI2.nsh"
!include "x64.nsh"
!include "FileFunc.nsh"
!define MUI_ICON "brand.ico"
!define MUI_UNICON "brand.ico"
!define MUI_WELCOMEFINISHPAGE_BITMAP "welcome.bmp"
!define MUI_WELCOMEPAGE_TITLE "拾言   v1.1.1 更新版"
!define MUI_WELCOMEPAGE_TEXT "将为当前用户安装抖音互动工作台、本机 AI 模型和视频取帧工具。请预留 3 GB 可用空间。$\r$\n$\r$\n安装后自动打开工作台，默认仅生成草稿。连接真实账号时，请自行授权浏览器脚本并扫码登录。$\r$\n$\r$\n如已打开拾言，请先关闭本地服务。缺少运行库时，Windows 可能提示安装 Microsoft Visual C++。"
!define MUI_PAGE_CUSTOMFUNCTION_SHOW WelcomeShow
!insertmacro MUI_PAGE_WELCOME
!insertmacro MUI_PAGE_INSTFILES
!define MUI_UNCONFIRMPAGE_TEXT_TOP "将移除拾言、本机模型与快捷方式。请先关闭工作台服务。账号配置、密钥与任务记录会保留在安装目录，浏览器脚本需在篡改猴里单独移除。"
!insertmacro MUI_UNPAGE_CONFIRM
!insertmacro MUI_UNPAGE_INSTFILES
!insertmacro MUI_LANGUAGE "SimpChinese"
!define ARP "Software\Microsoft\Windows\CurrentVersion\Uninstall\ShiyanStudio"
Var isolated
Var startFolder
Var deskLink
Function WelcomeShow
  GetDlgItem $0 $HWNDPARENT 1
  SendMessage $0 ${WM_SETTEXT} 0 "STR:立即安装"
FunctionEnd
Function .onInit
  ${IfNot} ${RunningX64}
    MessageBox MB_ICONSTOP "此安装包需要 64 位 Windows。" /SD IDOK
    Abort
  ${EndIf}
  SetShellVarContext current
  StrCpy $isolated 0
  StrCpy $INSTDIR "$LOCALAPPDATA\Programs\Shiyan"
  StrCpy $startFolder "$SMPROGRAMS\拾言"
  StrCpy $deskLink "$DESKTOP\拾言.lnk"
  ${GetParameters} $R0
  ClearErrors
  ${GetOptions} $R0 "/ISOLATED" $R1
  IfErrors normal
    StrCpy $isolated 1
    StrCpy $INSTDIR "$EXEDIR\安装验证 Shiyan"
    StrCpy $startFolder "$INSTDIR\测试菜单"
    StrCpy $deskLink "$INSTDIR\桌面拾言.lnk"
  normal:
FunctionEnd

Section "拾言"
  SetOutPath "$INSTDIR"
  SetOverwrite on
  ${If} $isolated == 0
    SetRegView 64
    ReadRegDWORD $0 HKLM "SOFTWARE\Microsoft\VisualStudio\14.0\VC\Runtimes\x64" "Minor"
    ${If} $0 < 44
      InitPluginsDir
      File "/oname=$PLUGINSDIR\vc_redist.x64.exe" "..\storage\build-v1\vc_redist.x64.exe"
      ClearErrors
      ExecWait '"$PLUGINSDIR\vc_redist.x64.exe" /install /passive /norestart' $1
      IfErrors warn
      ${If} $1 == 3010
        MessageBox MB_OK "运行库安装完毕，请在使用本机模型前重启电脑。" /SD IDOK
      ${ElseIf} $1 != 0
      ${AndIf} $1 != 1638
        warn:
        MessageBox MB_ICONEXCLAMATION|MB_OK "未完成运行库安装。如本机模型无法启动，请按使用说明安装 Microsoft Visual C++ x64。" /SD IDOK
      ${EndIf}
    ${EndIf}
    SetRegView 32
  ${EndIf}
  !include "..\storage\build-v1\files.nsh"
  SetOutPath "$INSTDIR"
  WriteUninstaller "$INSTDIR\卸载拾言.exe"
  CreateDirectory "$startFolder"
  CreateShortCut "$deskLink" "$INSTDIR\拾言.exe"
  CreateShortCut "$startFolder\拾言.lnk" "$INSTDIR\拾言.exe"
  CreateShortCut "$startFolder\拾言 · 允许发布.lnk" "$INSTDIR\拾言.exe" "--publish"
  CreateShortCut "$startFolder\拾言 · 外部模型（仅草稿）.lnk" "$INSTDIR\拾言.exe" "--external"
  CreateShortCut "$startFolder\拾言 · 外部模型（允许发布）.lnk" "$INSTDIR\拾言.exe" "--external --publish"
  CreateShortCut "$startFolder\使用说明.lnk" "$INSTDIR\douyin-cli\studio\public\guide.html"
  CreateShortCut "$startFolder\卸载拾言.lnk" "$INSTDIR\卸载拾言.exe"
  ${If} $isolated == 1
    WriteINIStr "$INSTDIR\test.ini" "test" "isolated" "1"
  ${Else}
    WriteRegStr HKCU "${ARP}" "DisplayName" "拾言 v1.1.1 更新版"
    WriteRegStr HKCU "${ARP}" "DisplayVersion" "1.1.1"
    WriteRegStr HKCU "${ARP}" "DisplayIcon" "$INSTDIR\拾言.exe"
    WriteRegStr HKCU "${ARP}" "InstallLocation" "$INSTDIR"
    WriteRegStr HKCU "${ARP}" "UninstallString" '"$INSTDIR\卸载拾言.exe"'
    WriteRegDWORD HKCU "${ARP}" "NoModify" 1
    WriteRegDWORD HKCU "${ARP}" "NoRepair" 1
    WriteRegDWORD HKCU "${ARP}" "EstimatedSize" ${KBYTES}
    IfSilent +2
    Exec '"$INSTDIR\拾言.exe"'
  ${EndIf}
SectionEnd

Section "Uninstall"
  SetShellVarContext current
  ReadINIStr $isolated "$INSTDIR\test.ini" "test" "isolated"
  ${If} $isolated == 1
    StrCpy $startFolder "$INSTDIR\测试菜单"
    StrCpy $deskLink "$INSTDIR\桌面拾言.lnk"
    Delete "$INSTDIR\test.ini"
  ${Else}
    StrCpy $startFolder "$SMPROGRAMS\拾言"
    StrCpy $deskLink "$DESKTOP\拾言.lnk"
    DeleteRegKey HKCU "${ARP}"
  ${EndIf}
  Delete "$deskLink"
  Delete "$startFolder\拾言.lnk"
  Delete "$startFolder\拾言 · 允许发布.lnk"
  Delete "$startFolder\拾言 · 外部模型（仅草稿）.lnk"
  Delete "$startFolder\拾言 · 外部模型（允许发布）.lnk"
  Delete "$startFolder\使用说明.lnk"
  Delete "$startFolder\卸载拾言.lnk"
  RMDir "$startFolder"
  !include "..\storage\build-v1\remove.nsh"
  Delete "$INSTDIR\卸载拾言.exe"
  RMDir "$INSTDIR"
SectionEnd
