"""Make src/core/writers/templates/mitti2.json from a project Mitti 2 saved.

    python3 scripts/make-mitti2-template.py SAVED.mitti2

A .mitti2 is an NSKeyedArchiver of plain dictionaries, arrays and plist values. The template
keeps the project's settings (preferences, video output, ATEM and NDI integration) and one cue
to copy, with the paths, bookmark, notes and anything else that says whose Mac it came from
taken out. Check what it prints. Types JSON hasn't are tagged as in bplist.ts.
"""
import base64
import json
import math
import plistlib
import sys
from pathlib import Path

OUT = Path(__file__).resolve().parent.parent / 'src/core/writers/templates/mitti2.json'


def decode(path):
    p = plistlib.load(open(path, 'rb'))
    objs = p['$objects']

    def conv(x):
        if isinstance(x, plistlib.UID):
            x = objs[x.data]
        if isinstance(x, dict) and '$class' in x:
            if 'NS.keys' in x:
                return {conv(k): conv(v) for k, v in zip(x['NS.keys'], x['NS.objects'])}
            if 'NS.objects' in x:
                return [conv(v) for v in x['NS.objects']]
            raise ValueError('unexpected class')
        return None if x == '$null' else x
    return conv(p['$top']['root'])


def tag(v):
    if isinstance(v, bool) or v is None or isinstance(v, (int, str)):
        return v
    if isinstance(v, float):
        return {'$real': v if math.isfinite(v) else 'nan'}
    if isinstance(v, bytes):
        return {'$data': base64.b64encode(v).decode()}
    if isinstance(v, list):
        return [tag(x) for x in v]
    if isinstance(v, dict):
        return {k: tag(x) for k, x in v.items()}
    raise TypeError(type(v))


if __name__ == '__main__':
    t = decode(sys.argv[1])
    cue = dict(sorted(t['playlistData'].values(), key=lambda c: c['index'])[0])
    for k in ('mediaPath', 'bookmarkdata', 'cuenotes', 'displayTitle', 'uid', 'cueid', 'maxchannels'):
        cue.pop(k, None)
    prefs = t['preferences']
    prefs['oscFeedbackTargetIP'] = '127.0.0.1'
    prefs['oscFeedbackTargetPopup'] = 'Custom'
    prefs['mainWindowFrame'] = '{{0, 0}, {1440, 900}}'
    for k in [k for k in prefs if k.startswith(('midi', 'dmx')) and k.endswith('Field')]:
        prefs[k] = ''
    prefs['audioOutputData']['audioDevicesPopup'] = "System's Default"
    out = {
        'preferences': prefs,
        'videoOutputSettings': t['videoOutputSettings'],
        'atemIntegrationSettings': {**t['atemIntegrationSettings'], 'selectedATEMTitle': 'Disabled'},
        'ndiIntegrationSettings': t['ndiIntegrationSettings'],
        'cue': cue,
    }
    OUT.write_text(json.dumps(tag(out), indent=1, ensure_ascii=False) + '\n')
    strings = sorted({s for s in json.dumps(out, default=str).split('"') if '/' in s or '.' in s})
    print(OUT, strings[:60])
