# Run in a clean Python 3.12 x64 virtual environment on Windows 11.
$ErrorActionPreference = 'Stop'
Set-Location $PSScriptRoot
python -m pip install -r requirements.txt pyinstaller==6.19.0
if ($LASTEXITCODE) { throw 'Dependency installation failed' }
New-Item -Force -ItemType Directory vendor | Out-Null
$url = 'https://github.com/official-stockfish/Stockfish/releases/download/sf_19/stockfish-windows-x86-64-universal.zip'
Invoke-WebRequest $url -OutFile vendor/stockfish.zip
$expected = '3c8bf1f9ea66a09350a40df4f632288285ac206d99f33ab5842c408fc30b48a7'
if ((Get-FileHash vendor/stockfish.zip -Algorithm SHA256).Hash -ne $expected) { throw 'Stockfish checksum mismatch' }
if (Test-Path vendor/stockfish) { throw 'Use a clean build directory without vendor/stockfish' }
Expand-Archive vendor/stockfish.zip -DestinationPath vendor
$env:STOCKFISH = (Resolve-Path vendor/stockfish/stockfish-windows-x86-64-universal.exe).Path
$env:LONG_GAME = '1'
python -m unittest discover -s tests -v
if ($LASTEXITCODE) { throw 'Tests failed' }
python -m PyInstaller --clean --noconfirm --windowed --onedir --name chessScanner --hidden-import win32job --hidden-import win32api app.py
if ($LASTEXITCODE) { throw 'Freezing failed' }
$licenses = New-Item -ItemType Directory -Force vendor/licenses
$packages = python -c 'import sysconfig; print(sysconfig.get_path("purelib"))'
Get-ChildItem $packages -Directory -Filter '*.dist-info' | ForEach-Object {
    $dest = New-Item -ItemType Directory -Force (Join-Path $licenses.FullName $_.Name)
    Get-ChildItem $_.FullName -Include 'LICENSE*','COPYING*','NOTICE*','METADATA' -Recurse -File | Copy-Item -Destination $dest.FullName
}
$pythonHome = python -c 'import sys; print(sys.base_prefix)'
Copy-Item "$pythonHome/LICENSE.txt" "$licenses/Python.txt"
$compiler = "${env:ProgramFiles(x86)}\Inno Setup 6\ISCC.exe"
if (!(Test-Path $compiler)) { $compiler = (Get-Command ISCC.exe).Source }
& $compiler installer.iss
if ($LASTEXITCODE) { throw 'Installer build failed' }
Get-FileHash dist/chessScanner-Setup-x64.exe
