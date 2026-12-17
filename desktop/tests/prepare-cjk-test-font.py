"""Create a tiny TrueType test font from OFL Noto CJK outlines. Test fixture tooling only."""
from pathlib import Path
from fontTools import subset
from fontTools.fontBuilder import FontBuilder
from fontTools.pens.ttGlyphPen import TTGlyphPen
from fontTools.pens.cu2quPen import Cu2QuPen
root=Path(__file__).resolve().parent.parent
font=subset.load_font(str(root/'.cache/NotoSansCJKsc-Regular.otf'),subset.Options())
options=subset.Options()
s=subset.Subsetter(options=options)
s.populate(text='中文验收：嵌入字体保持清晰。第二行中文与英文混排 PDF 7429。')
s.subset(font)
order=font.getGlyphOrder();glyphset=font.getGlyphSet();glyphs={}
for name in order:
 pen=TTGlyphPen(glyphset);glyphset[name].draw(Cu2QuPen(pen,max_err=1.0,all_quadratic=True));glyphs[name]=pen.glyph()
fb=FontBuilder(font['head'].unitsPerEm,isTTF=True)
fb.setupGlyphOrder(order);fb.setupCharacterMap(font.getBestCmap());fb.setupGlyf(glyphs)
fb.setupHorizontalMetrics({name:font['hmtx'][name] for name in order})
fb.setupHorizontalHeader(ascent=font['hhea'].ascent,descent=font['hhea'].descent)
fb.setupNameTable({'familyName':'Desktop Audit CJK','styleName':'Regular','uniqueFontIdentifier':'Desktop-Audit-CJK-7429','fullName':'Desktop Audit CJK Regular','psName':'DesktopAuditCJK-Regular','licenseDescription':'Derived test subset of Noto Sans CJK SC, SIL Open Font License 1.1. See NOTO-LICENSE.txt.'})
fb.setupOS2(sTypoAscender=font['hhea'].ascent,sTypoDescender=font['hhea'].descent,usWinAscent=font['OS/2'].usWinAscent,usWinDescent=font['OS/2'].usWinDescent)
fb.setupPost();fb.setupMaxp();fb.save(str(root/'.cache/DesktopAuditCJK.ttf'))
print('Created TrueType test font with',len(order),'glyphs')
