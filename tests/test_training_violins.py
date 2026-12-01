"""Check KDE display bounds against a small, synthetic training set."""
import json
import subprocess
import sys
import tempfile
from pathlib import Path

root = Path(__file__).resolve().parents[1]
with tempfile.TemporaryDirectory() as directory:
    folder = Path(directory)
    (folder / 'features.csv').write_text('id_export,positive,signed,constant\n' + ''.join(
        f'{i},{i / 100},{(i - 20) / 10},1\n' for i in range(40)))
    (folder / 'splits.csv').write_text('id_export,split\n' + ''.join(f'{i},train\n' for i in range(40)))
    subprocess.run([sys.executable, str(root / 'tools/generate_training_violins.py'),
                    '--features', str(folder / 'features.csv'), '--splits', str(folder / 'splits.csv'),
                    '--output', str(folder / 'out.json')], check=True)
    features = {item['id']: item for item in json.loads((folder / 'out.json').read_text())['features']}
    assert features['positive']['domain'][0] == 0
    assert features['signed']['domain'][0] < -2
    assert features['constant']['available'] is False
    assert all(len(features[key]['density']) == 101 for key in ('positive', 'signed'))
print('PASS synthetic KDE bounds and unavailable constant feature')
