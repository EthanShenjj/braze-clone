"""Protocol checks against the installed official LightGBM (no mocks)."""
import json, pathlib, subprocess, sys, unittest
SCRIPT = pathlib.Path(__file__).resolve().parents[1] / 'scripts' / 'predictive-lightgbm.py'

def protocol(payload):
    result = subprocess.run([sys.executable, str(SCRIPT)], input=json.dumps(payload), text=True, capture_output=True, timeout=120)
    return result, json.loads(result.stdout) if result.returncode == 0 else json.loads(result.stderr.strip().splitlines()[-1])

class LightGBMProtocolTests(unittest.TestCase):
    def test_actual_official_package_and_text_reload(self):
        x = [[i % 10, i // 10] for i in range(100)]
        y = [int(row[0] >= 5) for row in x]
        result, trained = protocol(dict(action='train', trainX=x, trainY=y, validX=x, validY=y, featureNames=['frequency','recency']))
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertEqual(trained['version'], '4.6.0')
        self.assertTrue(trained['modelText'].startswith('tree\nversion='))
        result, predicted = protocol(dict(action='predict', modelText=trained['modelText'], x=x))
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertEqual(predicted['predictions'], trained['validationPredictions'])
    def test_single_class_and_nonfinite_matrix_are_rejected(self):
        result, error = protocol(dict(action='train', trainX=[[1],[2]], trainY=[1,1], validX=[[1],[2]], validY=[0,1], featureNames=['x']))
        self.assertNotEqual(result.returncode, 0)
        self.assertIn('classes', error['error'])
        result, error = protocol(dict(action='train', trainX=[[float('nan')]], trainY=[1], validX=[[1]], validY=[1], featureNames=['x']))
        self.assertNotEqual(result.returncode, 0)
        self.assertIn('non-finite', error['error'])
    def test_pickle_or_unknown_protocol_cannot_be_loaded(self):
        result, error = protocol(dict(action='predict', modelText='pickle content', x=[[1]]))
        self.assertNotEqual(result.returncode, 0)
        self.assertIn('text model', error['error'])

if __name__ == '__main__':
    unittest.main()
