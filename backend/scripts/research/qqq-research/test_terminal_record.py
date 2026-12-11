"""Exercise the actual external supervisor terminal recorder, no network."""
import json
import subprocess
import sys
import unittest
from pathlib import Path


class TerminalControls(unittest.TestCase):
    def test_actual_recorder_exit_codes_and_no_overwrite(self):
        source=Path('/repo/scripts/research-qqq-source-sandbox.sh').read_text()
        code=source.split("<<'TERMINAL'\n",1)[1].split('\nTERMINAL',1)[0]
        for exit_code in (0,1,124,137,143):
            root=Path('/work')/('terminal-'+str(exit_code));root.mkdir()
            (root/'stdout.log').write_text('fixture output')
            (root/'stderr.log').write_text('fixture error')
            command=[sys.executable,'-I','-S','-B','-',str(root),str(exit_code)]
            result=subprocess.run(command,input=code.encode(),capture_output=True)
            self.assertEqual(result.returncode,0,result.stderr.decode())
            report=json.loads((root/'launch-terminal.json').read_text())
            self.assertEqual(report['exitCode'],exit_code)
            self.assertIn('stdout.log',report['files'])
            self.assertNotEqual(subprocess.run(command,input=code.encode(),capture_output=True).returncode,0)


if __name__=='__main__':unittest.main(verbosity=2)
