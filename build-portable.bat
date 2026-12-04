@echo off
rem Builds the portable archive, then drops what the finished zip no longer needs:
rem the frontend bundle and the NSIS installer. Rust artifacts stay in target\
rem so the next build is incremental.
rem pnpm build exits non-zero after the bundles are written (no updater signing key),
rem so the portable step and the cleanup are gated on the zip, not on that exit code.
cd /d "%~dp0"
del /q Clash.Verge_*_portable.zip
call pnpm i
call pnpm build
call pnpm portable
if not exist Clash.Verge_*_portable.zip exit /b 1
rd /s /q dist target\release\bundle
