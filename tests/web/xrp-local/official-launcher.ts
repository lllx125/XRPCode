// Test helper: the official XRPWeb `/main.py` text (`updateMainFile`) for `path`.
export function buildOfficial(path: string): string {
  const fileToEx2 = path.startsWith("/") ? path.slice(1) : path;
  const lit = (s: string) => (s.includes("'") || s.includes("\\") ? JSON.stringify(s) : `'${s}'`);
  return (
    "import os\nimport sys\nimport time\nFILE_PATH = '/lib/ble/isrunning'\ndoNothing = False\n" +
    "x = os.dupterm(None, 0)\nif(x == None):\n   import ble.blerepl\nelse:\n   os.dupterm(x,0)\ntry:\n" +
    "   with open(FILE_PATH, 'r+b') as file:\n      byte = file.read(1)\n      if byte == b'\\x01':\n" +
    "         file.seek(0)\n         file.write(b'\\x00')\n         doNothing = True\n   if(not doNothing):\n" +
    `       with open(${lit(path)}, mode='r') as exfile:\n           code = exfile.read()\n` +
    `       execCode = compile(code, ${lit(fileToEx2)}, 'exec')\n       exec(execCode)\n` +
    "except Exception as e:\n   import sys\n   sys.print_exception(e)\nfinally:\n   import gc\n   gc.collect()\n" +
    "   if 'XRPLib.resetbot' in sys.modules:\n      del sys.modules['XRPLib.resetbot']\n   import XRPLib.resetbot"
  );
}
