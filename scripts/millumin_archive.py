"""Read, change and write Millumin 5 project files (.millumin).

A .millumin file is an NSKeyedArchiver binary plist: a flat '$objects' list in which objects
refer to each other by UID (index), and each object's '$class' points at a class description
({'$classname', '$classes'}). Millumin is not scriptable, so a project is made by
editing a project Millumin saved: objects are copied from it (clone), new ones are added, and
save() writes only what the root still reaches, renumbered.

Millumin's containers, as it archives them:
  ThreadSafeArray     {'$0': NSMutableArray}             NSMutableArray {'NS.objects': [...]}
  ThreadSafeMapTable  {'$0': NSMapTable}                 NSMapTable {'$0': 0, '$1': 0,
                       '$2': key1, '$3': value1, ..., then one more '$n': $null, 'NS.count': n}
"""
import collections
import copy
import itertools
import plistlib
from plistlib import UID

NULL = UID(0)


class Archive:
    def __init__(self, path):
        with open(path, 'rb') as f:
            self.plist = plistlib.load(f)
        self.objs = self.plist['$objects']
        self.root = self.plist['$top']['root'].data
        self._plans = {}
        self._uids = itertools.count(0x5F0000000000)
        self._parents = None

    # ---- reading
    def get(self, ref):
        return self.objs[ref.data if isinstance(ref, UID) else ref]

    def cls(self, ref):
        o = self.get(ref)
        if isinstance(o, dict) and '$class' in o:
            return self.objs[o['$class'].data]['$classname']
        return None

    def value(self, ref):
        """A scalar field's value: strings come back as str (NSMutableString unwrapped)."""
        if not isinstance(ref, UID):
            return ref
        o = self.get(ref)
        if isinstance(o, dict) and 'NS.string' in o:
            return o['NS.string']
        return None if ref.data == 0 else o

    def find(self, classname):
        return [i for i, o in enumerate(self.objs) if isinstance(o, dict) and '$class' in o
                and self.cls(i) == classname]

    def class_uid(self, classname):
        for i, o in enumerate(self.objs):
            if isinstance(o, dict) and o.get('$classname') == classname:
                return UID(i)
        raise KeyError(classname)

    def items(self, ref):
        """The UIDs held by a ThreadSafeArray or NSMutableArray."""
        o = self.get(ref)
        if '$0' in o and 'NS.objects' not in o:
            o = self.get(o['$0'])
        return o['NS.objects']

    def map_pairs(self, ref):
        """[(key, value)] of a ThreadSafeMapTable or NSMapTable."""
        o = self.get(ref)
        if 'NS.count' not in o:
            o = self.get(o['$0'])
        return [(o[f'${2 + 2 * k}'], o[f'${3 + 2 * k}']) for k in range(o['NS.count'])]

    # ---- making
    def add(self, obj):
        self.objs.append(obj)
        self._parents = None
        return UID(len(self.objs) - 1)

    def new_uid(self):
        return next(self._uids)

    def string(self, s):
        """An NSString field. Objects are always stored by reference: a str written inline
        into an object reads back as nil (a source with an inline path has no file)."""
        return self.add(s)

    def mstring(self, s):
        return self.add({'$class': self.class_uid('NSMutableString'), 'NS.string': s})

    def set_items(self, ref, uids):
        o = self.get(ref)
        if '$0' in o and 'NS.objects' not in o:
            o = self.get(o['$0'])
        o['NS.objects'] = list(uids)

    def map_table(self, pairs):
        """A new ThreadSafeMapTable holding [(key UID, value UID)], as Millumin writes one."""
        m = {'$class': self.class_uid('NSMapTable'), '$0': 0, '$1': 0}
        for k, (key, val) in enumerate(pairs):
            m[f'${2 + 2 * k}'], m[f'${3 + 2 * k}'] = key, val
        m[f'${2 + 2 * len(pairs)}'] = NULL
        m['NS.count'] = len(pairs)
        return self.add({'$class': self.class_uid('ThreadSafeMapTable'), '$0': self.add(m)})

    def _kids(self, i):
        o = self.objs[i]
        if not isinstance(o, dict) or '$classname' in o:
            return []
        out = []
        for k, v in o.items():
            if k == '$class':
                continue
            if isinstance(v, UID):
                out.append((k, v.data))
            elif isinstance(v, list):
                out += [(k, x.data) for x in v if isinstance(x, UID)]
        return [(k, c) for k, c in out if c != 0 and not
                (isinstance(self.objs[c], dict) and '$classname' in self.objs[c])]

    def _plan(self, root, skip):
        """The objects a copy of root gets copies of: those it reaches (not through skip keys
        on root itself) that nothing outside it refers to. Anything shared with the rest of
        the project (a transition effect, a name string) stays shared."""
        key = (root, tuple(sorted(skip)))
        if key in self._plans:
            return self._plans[key]
        if self._parents is None:
            self._parents = collections.defaultdict(set)
            for i in range(len(self.objs)):
                for _, c in self._kids(i):
                    self._parents[c].add(i)
        shared = set()
        while True:
            reach, todo = {root}, [root]
            while todo:
                i = todo.pop()
                for k, c in self._kids(i):
                    if (i == root and k in skip) or c in shared or c in reach:
                        continue
                    reach.add(c)
                    todo.append(c)
            more = {x for x in reach if x != root and self._parents[x] - reach}
            if not more:
                break
            shared |= more
        self._plans[key] = sorted(reach)
        return self._plans[key]

    def clone(self, ref, skip=()):
        """A copy of the object at ref with copies of everything only it owns, fresh 'uid's.
        Fields named in skip are copied as they are (still pointing at the originals)."""
        root = ref.data if isinstance(ref, UID) else ref
        plan = self._plan(root, set(skip))
        base = len(self.objs)
        remap = {old: base + n for n, old in enumerate(plan)}

        def fix(v):
            if isinstance(v, UID) and v.data in remap:
                return UID(remap[v.data])
            if isinstance(v, list):
                return [fix(x) for x in v]
            return v

        for old in plan:
            o = copy.deepcopy(self.objs[old])
            if isinstance(o, dict):
                for k in o:
                    if k != '$class' and not (old == root and k in skip):
                        o[k] = fix(o[k])
                if 'uid' in o:
                    o['uid'] = self.new_uid()
            self.objs.append(o)
        self._parents = None
        return UID(remap[root])

    # ---- writing
    def save(self, path):
        """Write what the root reaches, renumbered in the order it is reached, $null first."""
        order, seen, todo = [0], {0}, [self.root]
        while todo:
            i = todo.pop(0)
            if i in seen:
                continue
            seen.add(i)
            order.append(i)
            o = self.objs[i]
            if isinstance(o, dict):
                for k, v in o.items():
                    refs = v if isinstance(v, list) else [v]
                    todo += [x.data for x in refs if isinstance(x, UID) and x.data not in seen]
        new = {old: n for n, old in enumerate(order)}

        def fix(v):
            if isinstance(v, UID):
                return UID(new[v.data])
            if isinstance(v, list):
                return [fix(x) for x in v]
            return v

        objs = []
        for old in order:
            o = self.objs[old]
            if isinstance(o, dict):
                o = {k: fix(v) for k, v in o.items()}
            objs.append(o)
        out = dict(self.plist)
        out['$objects'] = objs
        out['$top'] = {'root': UID(new[self.root])}
        with open(path, 'wb') as f:
            plistlib.dump(out, f, fmt=plistlib.FMT_BINARY, sort_keys=False)
        return len(objs)
