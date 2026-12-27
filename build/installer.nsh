; 1.0.1 的卸载程序不识别 --updated，还会启动延迟删除安装目录的批处理。
; 在 electron-builder 的默认安装段之前，用本次包内的卸载程序处理旧安装。
; 数据始终留在原位，不搬移或覆盖用户库。出现异常时不得回退到旧卸载程序。
!macro migrateVault ROOT MODE
  ReadRegStr $R0 ${ROOT} "${UNINSTALL_REGISTRY_KEY}" UninstallString
  ${If} $R0 != ""
    ReadRegStr $R1 ${ROOT} "${INSTALL_REGISTRY_KEY}" InstallLocation
    ${If} $R1 == ""
    ${OrIfNot} ${FileExists} "$R1\${APP_EXECUTABLE_FILENAME}"
    ${OrIfNot} ${FileExists} "$R1\resources\app.asar"
      SetErrorLevel 2
      Abort "旧版安装路径不完整。未调用旧卸载程序，请先备份并检查旧版目录。"
    ${EndIf}

    InitPluginsDir
    File "/oname=$PLUGINSDIR\vault-upgrade.exe" "${UNINSTALLER_OUT_FILE}"
    ClearErrors
    ExecWait '"$PLUGINSDIR\vault-upgrade.exe" /S /${MODE} --updated /KEEP_APP_DATA _?=$R1' $R2
    ${If} ${Errors}
    ${OrIf} $R2 != 0
      SetErrorLevel 2
      Abort "未能更新旧版本。请退出程序并检查安装目录权限后重试。"
    ${EndIf}
    ReadRegStr $R0 ${ROOT} "${UNINSTALL_REGISTRY_KEY}" UninstallString
    ${If} $R0 != ""
      SetErrorLevel 2
      Abort "旧版卸载记录仍存在。为保护数据，已中止安装。"
    ${EndIf}
    ClearErrors
  ${EndIf}
!macroend

!macro customHeader
  !ifndef BUILD_UNINSTALLER
    Section "-ProtectVault"
      ; 与模板的 SHELL_CONTEXT 和 all-users 的附加 HKCU 检查保持一致。
      ${If} $installMode == "all"
        !insertmacro migrateVault HKLM allusers
      ${EndIf}
      !insertmacro migrateVault HKCU currentuser
    SectionEnd
  !endif
!macroend

!macro customUnInstall
  ; 默认模板已按 --updated 保护 Roaming 数据。主动卸载才清理额外的本机缓存。
  ${IfNot} ${isUpdated}
    SetShellVarContext current
    RMDir /r "$LOCALAPPDATA\${PRODUCT_NAME}"
  ${EndIf}
  ; 释放当前工作目录后只尝试删除空目录，不启动任何延迟删除任务。
  SetOutPath "$TEMP"
  RMDir "$INSTDIR"
!macroend

; 默认模板会递归清空安装目录。按包内清单同卷暂存，可还原被占用之前移走的文件。
!ifdef BUILD_UNINSTALLER
  !include "${PROJECT_DIR}\dist-electron\installer-files.nsh"
!endif

!macro vaultStage FILE ID
  ${If} ${FileExists} "$INSTDIR\${FILE}"
    ClearErrors
    Rename "$INSTDIR\${FILE}" "$R9\${ID}"
    IfErrors vaultRollback
  ${EndIf}
!macroend

!macro vaultRestore FILE ID
  ${If} ${FileExists} "$R9\${ID}"
    Rename "$R9\${ID}" "$INSTDIR\${FILE}"
  ${EndIf}
!macroend

!macro vaultDiscard FILE ID
  Delete "$R9\${ID}"
!macroend

!macro customRemoveFiles
  SetOutPath "$TEMP"
  ClearErrors
  GetTempFileName $R9 "$INSTDIR"
  IfErrors vaultStop
  Delete "$R9"
  CreateDirectory "$R9"
  IfErrors vaultStop
  !insertmacro vaultFiles vaultStage
  !insertmacro vaultFiles vaultDiscard
  RMDir "$R9"
  !insertmacro vaultFolders
  RMDir "$INSTDIR"
  ClearErrors
  Goto vaultComplete

  vaultRollback:
    !insertmacro vaultFiles vaultRestore
    RMDir "$R9"
  vaultStop:
    SetErrorLevel 2
    Abort "应用文件被占用或目录无法写入。请关闭程序并检查权限。"
  vaultComplete:
!macroend
