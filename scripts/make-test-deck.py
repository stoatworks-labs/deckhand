"""The test deck (test/fixtures/sample.pptx), for the unit tests and for checking an export
in the real apps:

  1  Fade on click build, 1 s fade transition          -> clip
  2  after-previous Fly In, 1 s fade                    -> clip
  3  no builds, 1 s fade                                -> still
  4  hidden                                             -> left out unless --hidden
  5  title placeholder with & < > ", notes, a 0.75 s push,
     moves on by itself after 3 s                       -> still that advances

    pip install python-pptx   then   python3 scripts/make-test-deck.py test/fixtures/sample.pptx
"""
import sys

from lxml import etree
from pptx import Presentation
from pptx.dml.color import RGBColor
from pptx.util import Emu, Pt

P = 'http://schemas.openxmlformats.org/presentationml/2006/main'


def bg(slide, rgb):
    f = slide.background.fill
    f.solid()
    f.fore_color.rgb = RGBColor.from_string(rgb)


def box(slide, x, y, w, h, rgb, text):
    s = slide.shapes.add_shape(1, Emu(x), Emu(y), Emu(w), Emu(h))
    s.fill.solid()
    s.fill.fore_color.rgb = RGBColor.from_string(rgb)
    s.line.fill.background()
    s.text_frame.text = text
    s.text_frame.paragraphs[0].runs[0].font.size = Pt(40)
    return s


def transition(slide, ms=1000, effect='<p:fade/>', extra=''):
    xml = (f'<p:transition xmlns:p="{P}" spd="slow" p14:dur="{ms}"{extra} '
           f'xmlns:p14="http://schemas.microsoft.com/office/powerpoint/2010/main">{effect}</p:transition>')
    el = etree.fromstring(xml)
    slide._element.append(el)  # after clrMapOvr; call before entrance() so timing follows


def entrance(slide, spid, preset, node_type, delay='indefinite'):
    """One entrance build. preset 10 = Fade, 2 = Fly In (from bottom)."""
    if preset == 10:
        effect = (f'<p:animEffect transition="in" filter="fade"><p:cBhvr><p:cTn id="7" dur="1000"/>'
                  f'<p:tgtEl><p:spTgt spid="{spid}"/></p:tgtEl></p:cBhvr></p:animEffect>')
        sub = 0
    else:
        effect = (f'<p:anim calcmode="lin" valueType="num"><p:cBhvr additive="base"><p:cTn id="7" dur="1000" fill="hold"/>'
                  f'<p:tgtEl><p:spTgt spid="{spid}"/></p:tgtEl><p:attrNameLst><p:attrName>ppt_y</p:attrName></p:attrNameLst>'
                  f'</p:cBhvr><p:tavLst><p:tav tm="0"><p:val><p:strVal val="1+#ppt_h/2"/></p:val></p:tav>'
                  f'<p:tav tm="100000"><p:val><p:strVal val="#ppt_y"/></p:val></p:tav></p:tavLst></p:anim>')
        sub = 4
    xml = f'''<p:timing xmlns:p="{P}"><p:tnLst><p:par><p:cTn id="1" dur="indefinite" restart="never" nodeType="tmRoot"><p:childTnLst>
<p:seq concurrent="1" nextAc="seek"><p:cTn id="2" dur="indefinite" nodeType="mainSeq"><p:childTnLst>
<p:par><p:cTn id="3" fill="hold"><p:stCondLst><p:cond delay="{delay}"/>{'<p:cond evt="onBegin" delay="0"><p:tn val="2"/></p:cond>' if delay != 'indefinite' else ''}</p:stCondLst><p:childTnLst>
<p:par><p:cTn id="4" fill="hold"><p:stCondLst><p:cond delay="0"/></p:stCondLst><p:childTnLst>
<p:par><p:cTn id="5" presetID="{preset}" presetClass="entr" presetSubtype="{sub}" fill="hold" nodeType="{node_type}"><p:stCondLst><p:cond delay="0"/></p:stCondLst><p:childTnLst>
<p:set><p:cBhvr><p:cTn id="6" dur="1" fill="hold"><p:stCondLst><p:cond delay="0"/></p:stCondLst></p:cTn><p:tgtEl><p:spTgt spid="{spid}"/></p:tgtEl><p:attrNameLst><p:attrName>style.visibility</p:attrName></p:attrNameLst></p:cBhvr><p:to><p:strVal val="visible"/></p:to></p:set>
{effect}
</p:childTnLst></p:cTn></p:par></p:childTnLst></p:cTn></p:par></p:childTnLst></p:cTn></p:par>
</p:childTnLst></p:cTn><p:prevCondLst><p:cond evt="onPrev" delay="0"><p:tgtEl><p:sldTgt/></p:tgtEl></p:cond></p:prevCondLst><p:nextCondLst><p:cond evt="onNext" delay="0"><p:tgtEl><p:sldTgt/></p:tgtEl></p:cond></p:nextCondLst></p:seq>
</p:childTnLst></p:cTn></p:par></p:tnLst><p:bldLst><p:bldP spid="{spid}" grpId="0" animBg="1"/></p:bldLst></p:timing>'''
    slide._element.append(etree.fromstring(xml))


prs = Presentation()
prs.slide_width, prs.slide_height = Emu(12192000), Emu(6858000)
blank = prs.slide_layouts[6]
EMU = 6350  # 1 px at 1920 wide

s1 = prs.slides.add_slide(blank)
bg(s1, '1F6FEB')
box(s1, 200 * EMU, 200 * EMU, 700 * EMU, 300 * EMU, 'FFFFFF', 'Static')
b = box(s1, 1000 * EMU, 600 * EMU, 700 * EMU, 300 * EMU, 'FFD33D', 'Fade on click')
transition(s1)
entrance(s1, b.shape_id, 10, 'clickEffect')

s2 = prs.slides.add_slide(blank)
bg(s2, 'D73A49')
box(s2, 200 * EMU, 200 * EMU, 700 * EMU, 300 * EMU, 'FFFFFF', 'Slide 2')
b = box(s2, 1000 * EMU, 600 * EMU, 700 * EMU, 300 * EMU, '2DA44E', 'Fly in after')
transition(s2)
entrance(s2, b.shape_id, 2, 'afterEffect', delay='0')

s3 = prs.slides.add_slide(blank)
bg(s3, '6F42C1')
box(s3, 200 * EMU, 200 * EMU, 700 * EMU, 300 * EMU, 'FFFFFF', 'Slide 3, no builds')
transition(s3)

s4 = prs.slides.add_slide(blank)
bg(s4, '444444')
box(s4, 200 * EMU, 200 * EMU, 700 * EMU, 300 * EMU, 'FFFFFF', 'Hidden')
s4._element.set('show', '0')

s5 = prs.slides.add_slide(prs.slide_layouts[5])  # Title Only
bg(s5, '0E2942')
s5.shapes.title.text = 'Q&A <live> "now"'
s5.notes_slide.notes_text_frame.text = 'Speaker note for five'
transition(s5, 750, '<p:push dir="u"/>', ' advTm="3000"')

prs.save(sys.argv[1])
print(sys.argv[1])
