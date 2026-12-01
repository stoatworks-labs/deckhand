"""Make src/core/writers/templates/millumin.json from a project Millumin 5 saved.

    python3 scripts/make-millumin-template.py SAVED.millumin

The saved project needs at least one column with a movie and an image media somewhere. It is
only read. What's written is that project cut down to the pieces deckhand copies: one layer
(no media), a column holding one movie, a column holding one image, the library's built-in
groups, and the transition effects. Then everything that says whose Mac it came from is
scrubbed: file paths, the host name, audio and video devices. Check the strings it prints.

The .millumin format is an NSKeyedArchiver binary plist; millumin_archive.py reads and writes it.
The JSON keeps the types a binary plist has and JSON hasn't: {"$uid": n} for a reference,
{"$real": x} for a real ("nan", "inf" and "-inf" as strings), {"$data": base64} for bytes, {"$date": seconds since 2001}.
"""
import base64
import datetime
import json
import math
import re
import sys
from pathlib import Path
from plistlib import UID

sys.path.insert(0, str(Path(__file__).resolve().parent))
from millumin_archive import NULL, Archive

OUT = Path(__file__).resolve().parent.parent / 'src/core/writers/templates/millumin.json'
PLACEHOLDER = '/deckhand/template.mov'


def canvas_stack(a, board):
    group = a.get(board['topGroup'])
    return [u for u in a.items(group['elements']) if a.cls(u) == 'FCCanvasStack'][0]


def cut(saved):
    a = Archive(saved)
    project = a.get(a.root)
    board = a.get(project['currentBoard'])
    stack = canvas_stack(a, board)
    lay = a.items(a.get(stack)['layers'])[0]
    a.get(lay)['currentMedia'] = NULL
    a.set_items(a.get(stack)['layers'], [lay])
    col = None
    for c in a.items(board['columns']):
        movies = [v for k, v in a.map_pairs(a.get(c)['mediasPerLayer']) if a.cls(v) == 'FCMovieMedia']
        if movies:
            col, movie = c, movies[0]
            break
    image = a.find('FCImageMedia')[0]
    o = a.get(col)
    o['mediasPerLayer'] = a.map_table([(lay, movie)])
    o['statesPerConnector'] = a.map_table([])
    o['title'] = NULL
    col2 = a.clone(col, skip=('mediasPerLayer', 'statesPerConnector'))
    a.get(col2)['mediasPerLayer'] = a.map_table([(lay, UID(image))])
    a.get(col2)['statesPerConnector'] = a.map_table([])
    a.set_items(board['columns'], [col, col2])
    lib = a.get(project['library'])
    a.set_items(lib['sources'], [])
    a.set_items(lib['groups'], [u for u in a.items(lib['groups']) if a.cls(u) in ('FCLibraryStaticGroup', 'FCLibraryGenericGroup')])
    static = [u for u in a.items(lib['groups']) if a.cls(u) == 'FCLibraryStaticGroup'][0]
    for m in (movie, UID(image)):
        src = a.get(a.get(m)['source'])
        src['identifier'] = src['name'] = a.string(PLACEHOLDER)
        src['libraryGroup'] = static
        src['proxyImageData'] = NULL if 'proxyImageData' in src else src.get('proxyImageData')
    # No outputs: the template's went to an NDI stream and a second display, and a show
    # shouldn't take over a screen when it opens. The user sets up the output in Millumin.
    outs = project['outputableObjects']
    a.set_items(outs, [u for u in a.items(outs) if a.cls(u) != 'FCVideoRouting'])
    # Sound through the Mac's own output, not the device the saved project last used.
    for i in a.find('FCAudioLayout') + a.find('FCMediaLayer'):
        if 'audioDeviceUid' in a.get(i):
            a.get(i)['audioDeviceUid'] = a.string('BuiltInSpeakerDevice')
    board['indexOfLaunchedColumn'] = -1
    project['basePath'] = a.string('/')
    return a


def reachable(a):
    seen, todo = {0}, [a.root]
    while todo:
        i = todo.pop()
        if i in seen:
            continue
        seen.add(i)
        o = a.objs[i]
        if isinstance(o, dict):
            for v in o.values():
                for x in (v if isinstance(v, list) else [v]):
                    if isinstance(x, UID):
                        todo.append(x.data)
    return seen


SCRUB = [
    (re.compile(r'^/Users/[^/]+.*'), '/'),
    (re.compile(r'[A-Za-z0-9-]+\.LOCAL', re.I), 'MAC'),
]


def tag(v):
    if isinstance(v, UID):
        return {'$uid': v.data}
    if isinstance(v, bool):
        return v
    if isinstance(v, float):
        return {'$real': v if math.isfinite(v) else ('nan' if math.isnan(v) else 'inf' if v > 0 else '-inf')}
    if isinstance(v, bytes):
        return {'$data': base64.b64encode(v).decode()}
    if isinstance(v, datetime.datetime):
        return {'$date': (v - datetime.datetime(2001, 1, 1)).total_seconds()}
    if isinstance(v, list):
        return [tag(x) for x in v]
    if isinstance(v, dict):
        return {k: tag(x) for k, x in v.items()}
    return v


if __name__ == '__main__':
    a = cut(sys.argv[1])
    tmp = OUT.with_suffix('.millumin')
    a.save(tmp)
    a = Archive(tmp)
    tmp.unlink()
    for i, o in enumerate(a.objs):
        if isinstance(o, str):
            for rx, rep in SCRUB:
                o = rx.sub(rep, o)
            a.objs[i] = o
        elif isinstance(o, dict) and isinstance(o.get('NS.string'), str):
            for rx, rep in SCRUB:
                o['NS.string'] = rx.sub(rep, o['NS.string'])
    OUT.write_text(json.dumps(tag(a.plist), indent=0, ensure_ascii=False) + '\n')
    strings = sorted({o for o in a.objs if isinstance(o, str)} | {o['NS.string'] for o in a.objs if isinstance(o, dict) and 'NS.string' in o})
    print(f'{OUT}: {len(a.objs)} objects')
    print(strings)
