; 引力场 Gravity · NSIS 卸载钩子
;
; electron-builder 会自动包含 buildResources 目录(build/)下的 installer.nsh,
; 不需要在 electron-builder.yml 里再写一行 include。
;
; 做的事只有一件:卸载时**清掉指向本次安装的**浏览器通信宿主注册。
; 不清的话,卸载之后 Chrome / Edge 里还留着一条指向空气的 NativeMessagingHosts 记录,
; 插件调用它只会得到一句浏览器自己的错误。
;
; ⚠️ **只删值等于本次安装路径的那条**。开发机上很可能还有一条指向仓库
; (apps/native-host/dist/…)的注册 —— 那是另一份宿主,卸载安装包不该把它一起端掉。
; 这里用 StrCmp 而不是 LogicLib 的 ${If}:少一个 !include,少一种打包期出错的方式。

!macro customUnInstall
  StrCpy $0 "$INSTDIR\resources\native-host\com.gravity.collector.json"

  ReadRegStr $1 HKCU "Software\Google\Chrome\NativeMessagingHosts\com.gravity.collector" ""
  StrCmp $1 $0 0 +2
  DeleteRegKey HKCU "Software\Google\Chrome\NativeMessagingHosts\com.gravity.collector"

  ReadRegStr $1 HKCU "Software\Microsoft\Edge\NativeMessagingHosts\com.gravity.collector" ""
  StrCmp $1 $0 0 +2
  DeleteRegKey HKCU "Software\Microsoft\Edge\NativeMessagingHosts\com.gravity.collector"
!macroend
