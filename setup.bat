@echo off
cd /d "%~dp0"
python -m pip install -q -r requirements.txt || goto end
python setup.py %*
:end
pause
