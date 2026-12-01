#!/usr/bin/env python3
"""Validate the public examples without private study data or checkpoints."""
import hashlib
import json
import math
import struct
from pathlib import Path

ROOT=Path(__file__).resolve().parents[1]
DOCS=ROOT/'docs'
EXAMPLES=DOCS/'resources/examples'
MODELS=['roi','eegnet','ddc','sgc']
OUTCOMES=['frequency','topography','reactivity','asymmetry','epileptiform','focal_slowing','bilateral_slowing','abnormal']
CHANNELS='Fp1 Fp2 F7 F3 Fz F4 F8 T7 C3 Cz C4 T8 P7 P3 Pz P4 P8 O1 O2'.split()
FORBIDDEN={'recording_duration_seconds','recordingdurationseconds','id_export','patient_id','patient_name','recording_date','birth_date','source_filename','start_seconds','end_seconds'}

def inspect_keys(value):
    if isinstance(value,dict):
        for key,child in value.items():
            assert key.lower() not in FORBIDDEN, f'Forbidden public metadata key: {key}'
            inspect_keys(child)
    elif isinstance(value,list):
        for child in value:inspect_keys(child)

def verify_payload(directory,spec,count):
    path=(directory/spec['path']).resolve()
    assert path.parent==directory.resolve() and path.is_file(), 'Invalid or missing asset'
    data=path.read_bytes()
    assert hashlib.sha256(data).hexdigest()==spec['sha256'], f'Hash mismatch: {path.name}'
    assert len(data)==count*4 and all(math.isfinite(x[0]) for x in struct.iter_unpack('<f',data)), f'Invalid float32 payload: {path.name}'

manifest=json.loads((EXAMPLES/'manifest.json').read_text())
assert [x['id'] for x in manifest['cases']]==[f'testeeg{i:02d}' for i in range(1,6)]
assert [x['id'] for x in manifest['models']]==MODELS
assert not list(DOCS.rglob('ig.f32'))
assert not (DOCS/'resources/demo').exists() and not (DOCS/'assets/js/mock-client.js').exists()
assert (ROOT/'LICENSE').read_bytes()==(DOCS/'terms/LICENSE.txt').read_bytes()
for entry in manifest['cases']:
    directory=EXAMPLES/entry['id']; meta=json.loads((directory/'metadata.json').read_text())
    inspect_keys(meta)
    assert meta['case_id']==entry['id'] and 'recording_duration_seconds' not in meta and 'attribution' not in meta
    assert meta['signal']['shape']==[19,3840] and meta['signal']['channels']==CHANNELS and meta['signal']['sample_rate_hz']==128 and meta['signal']['duration_seconds']==30
    assert [f['id'] for f in meta['findings']]==OUTCOMES
    for finding in meta['findings']:
        assert set(finding['scores'])==set(MODELS) and finding['best_model'] in MODELS
        assert all(isinstance(v,(int,float)) and math.isfinite(v) and 0<=v<=1 for v in finding['scores'].values())
    verify_payload(directory,meta['signal'],19*3840)
    verify_payload(directory,meta['features'],len(meta['features']['names']))
    ig=meta['deep_attributions'];assert ig['shape']==[2,8,30,19] and ig['models']==['ddc','sgc'] and ig['outcomes']==OUTCOMES
    assert ig['input_signal_sha256']==meta['signal']['sha256']
    assert ig['channels']==CHANNELS and ig['relative_input_intervals_seconds']==[[0,10],[10,20],[20,30]]
    assert ig['method_version']=='study-segment-ig-1'
    verify_payload(directory,ig,2*8*30*19)
    variants=meta['display_presets']['variants'];assert set(variants)=={f'{i:03b}' for i in range(8)}
    for spec in variants.values():verify_payload(directory,spec,19*3840)
print('PASS public example payload hashes, shapes, finiteness, catalog and license copies')
