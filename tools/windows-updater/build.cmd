@echo off
setlocal
cd /d "%~dp0"
set "CSC=%SystemRoot%\Microsoft.NET\Framework\v4.0.30319\csc.exe"
set "FLAGS=/nologo /codepage:65001 /optimize+ /platform:anycpu /r:System.Net.Http.dll /r:System.Web.Extensions.dll /r:System.IO.Compression.dll /r:System.Windows.Forms.dll /r:System.Drawing.dll"
"%CSC%" %FLAGS% /target:winexe /out:SCU-Course-Grabber-Updater.exe Updater.cs App.cs
if errorlevel 1 exit /b 1
if /i not "%~1"=="test" exit /b 0
"%CSC%" %FLAGS% /target:exe /out:Updater.Tests.exe Updater.cs Tests.cs
exit /b %errorlevel%
