@echo off
chcp 936 >nul
setlocal
cd /d "%~dp0"

where node >nul 2>nul
if errorlevel 1 (
  echo [NetPulse] 未检测到 Node.js，请先安装 Node.js 18 或更高版本。
  echo.
  pause
  exit /b 1
)

rem 端口已在监听，就直接打开浏览器，不重复启动服务
netstat -ano | findstr ":8788" | findstr "LISTENING" >nul 2>nul
if not errorlevel 1 (
  start "" http://127.0.0.1:8788/
  exit /b 0
)

start "" http://127.0.0.1:8788/
node server.js

echo.
echo [NetPulse] 服务已退出，按任意键关闭窗口。
pause
