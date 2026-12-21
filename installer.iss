[Setup]
AppId=chessScanner
AppName=chessScanner
AppVersion=0.2.3
DefaultDirName={localappdata}\Programs\chessScanner
PrivilegesRequired=lowest
ArchitecturesAllowed=x64compatible and not arm64
ArchitecturesInstallIn64BitMode=x64compatible
; Qt 6.10 requires Windows 10 version 1809 or later.
MinVersion=10.0.17763
OutputDir=dist
OutputBaseFilename=chessScanner-Setup-x64
Compression=lzma2
SolidCompression=yes
UninstallDisplayIcon={app}\chessScanner.exe
WizardStyle=modern

[Files]
Source: "fonts\*"; DestDir: "{app}\fonts"; Flags: ignoreversion
Source: "dist\chessScanner\*"; DestDir: "{app}"; Flags: recursesubdirs ignoreversion
Source: "vendor\stockfish\*"; DestDir: "{app}\stockfish"; Flags: recursesubdirs ignoreversion
Source: "*.py"; DestDir: "{app}\source"
Source: "requirements.txt"; DestDir: "{app}\source"
Source: "installer.iss"; DestDir: "{app}\source"
Source: "build.ps1"; DestDir: "{app}\source"
Source: "tests\*"; DestDir: "{app}\source\tests"; Excludes: "__pycache__\*"; Flags: recursesubdirs
Source: "*.md"; DestDir: "{app}"
Source: "vendor\licenses\*"; DestDir: "{app}\licenses"; Flags: recursesubdirs

[Icons]
Name: "{autoprograms}\chessScanner"; Filename: "{app}\chessScanner.exe"

[Run]
Filename: "{app}\chessScanner.exe"; Flags: nowait; Check: RestartRequested

[Code]
function RestartRequested: Boolean;
begin
  Result := ExpandConstant('{param:RESTARTAPP|0}') = '1';
end;
