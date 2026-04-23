@echo off
chcp 65001 >nul
set NODE="C:\Program Files\nodejs\node.exe"
set NPM="C:\Program Files\nodejs\npm.cmd"

echo ===================================
echo   Event Check-in System
echo ===================================
echo.

if not exist "node_modules" (
    echo กำลังติดตั้ง dependencies ครั้งแรก รอสักครู่...
    %NPM% install
    echo.
)

echo กำลังเริ่มระบบ...
echo.
echo  หน้าลงทะเบียนลูกค้า : http://localhost:3000/register.html
echo  หน้าสแกน (พนักงาน)  : http://localhost:3000/scan.html
echo  หน้า Admin           : http://localhost:3000/admin.html
echo.
echo  อย่าปิดหน้าต่างนี้ระหว่างใช้งาน
echo  กด Ctrl+C เพื่อปิดระบบ
echo.

timeout /t 2 /nobreak >nul
start "" "http://localhost:3000/register.html"

%NODE% server.js
pause
