"""Generate non-private advanced acceptance fixtures. Requires reportlab, pillow, python-docx, openpyxl, python-pptx."""
from pathlib import Path
import io, random, json, subprocess
from reportlab.pdfgen import canvas
from reportlab.lib.utils import ImageReader
from reportlab.pdfbase import pdfmetrics
from reportlab.pdfbase.cidfonts import UnicodeCIDFont
from PIL import Image, ImageDraw, ImageFont
from docx import Document
from docx.shared import Pt
from openpyxl import Workbook
from pptx import Presentation
from pptx.util import Inches

root=Path(__file__).resolve().parent
out=root/'fixtures'
out.mkdir(exist_ok=True)

c=canvas.Canvas(str(out/'text.pdf'),pagesize=(595,842))
for i in range(2):
 c.setFont('Helvetica',24);c.drawString(48,760,f'AUDIT ORIGINAL PAGE {i+1}')
 c.setFont('Helvetica',14);c.drawString(48,710,'BentoPDF Desktop advanced acceptance')
 c.drawString(48,670,'CONFIDENTIAL-REMOVE-7429')
 c.drawString(48,630,'PUBLIC-KEEP-5318')
 c.showPage()
c.save()

pdfmetrics.registerFont(UnicodeCIDFont('STSong-Light'))
c=canvas.Canvas(str(out/'cjk-unembedded.pdf'),pagesize=(595,842))
c.setFont('Helvetica',22);c.drawString(45,760,'CJK FONT AUDIT')
c.setFont('STSong-Light',18);c.drawString(45,710,'中文验收：这是未嵌入字体的测试。')
c.drawString(45,670,'第二行文字需要在预览与导出中一致。');c.save()

c=canvas.Canvas(str(out/'form.pdf'),pagesize=(595,842))
c.setFont('Helvetica',22);c.drawString(48,760,'FORM AUDIT')
c.setFont('Helvetica',12);c.drawString(48,710,'Name:')
c.acroForm.textfield(name='full_name',tooltip='Full name',x=110,y=695,width=250,height=30,value='Original name')
c.drawString(48,650,'Project:')
c.acroForm.textfield(name='project',tooltip='Project',x=110,y=635,width=250,height=30,value='Original project')
c.acroForm.checkbox(name='approved',tooltip='Approved',x=48,y=580,checked=False)
c.drawString(75,585,'Approved');c.save()

font_candidates=['/System/Library/Fonts/Supplemental/Arial.ttf','/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf','C:/Windows/Fonts/arial.ttf']
font_path=next((p for p in font_candidates if Path(p).exists()),None)
font=ImageFont.truetype(font_path,56) if font_path else ImageFont.load_default(size=56)
scan=Image.new('RGB',(1600,1200),'white');draw=ImageDraw.Draw(scan)
english=['BENTO DESKTOP OCR','Invoice number 7429','Total amount 1234.56','Searchable text should survive export']
for i,text in enumerate(english):draw.text((100,120+i*160),text,font=font,fill='black')
scan.save(out/'scan-english.png')
c=canvas.Canvas(str(out/'scan-english.pdf'),pagesize=(800,600));c.drawImage(ImageReader(scan),0,0,width=800,height=600);c.save()

hungarian=['MAGYAR OCR ELLENŐRZÉS','Számla száma: 7429','Végösszeg: 12 345,67 Ft','Árvíztűrő tükörfúrógép']
hscan=Image.new('RGB',(1700,1100),'white');hd=ImageDraw.Draw(hscan)
for i,text in enumerate(hungarian):hd.text((100,100+i*190),text,font=font,fill='black')
hscan.save(out/'scan-hungarian.png')
c=canvas.Canvas(str(out/'scan-hungarian.pdf'),pagesize=(850,550));c.drawImage(ImageReader(hscan),0,0,width=850,height=550);c.save()

noto=root.parent/'.cache/NotoSansCJKsc-Regular.otf'
if noto.exists() and noto.stat().st_size>1_000_000:
 cfont=ImageFont.truetype(str(noto),60)
 cscan=Image.new('RGB',(1700,1000),'white');d=ImageDraw.Draw(cscan)
 chinese=['中文文档识别测试','合同编号：二零二六','金额合计：一千元','保留文字和页面内容']
 for i,text in enumerate(chinese):d.text((100,90+i*180),text,font=cfont,fill='black')
 cscan.save(out/'scan-chinese.png')
 c=canvas.Canvas(str(out/'scan-chinese.pdf'),pagesize=(850,500));c.drawImage(ImageReader(cscan),0,0,width=850,height=500);c.save()

random.seed(7429)
photo=Image.effect_noise((1800,2400),36).convert('RGB')
# Structured bands and text make a deterministic scanner-like compression target.
d=ImageDraw.Draw(photo)
for i in range(28):
 y=80+i*75;d.rectangle((80,y,1720,y+48),fill=(240,240,240));d.text((100,y),f'IMAGE ROW {i+1}  7429',font=font,fill=(20,20,20))
jpeg=io.BytesIO();photo.save(jpeg,format='JPEG',quality=98,subsampling=0)
c=canvas.Canvas(str(out/'compression.pdf'),pagesize=(600,800));c.drawImage(ImageReader(io.BytesIO(jpeg.getvalue())),0,0,width=600,height=800)
c.setFillColorRGB(1,1,1);c.rect(35,720,530,45,fill=1,stroke=0)
c.setFillColorRGB(0,0,0);c.setFont('Helvetica',18);c.drawString(48,735,'COMPRESS KEEP TEXT 7429');c.save()

doc=Document();doc.add_heading('BENTO OFFICE AUDIT',0)
doc.add_paragraph('Word conversion text 7429. 中文文档转换验收。')
table=doc.add_table(rows=1,cols=3);table.rows[0].cells[0].text='Item';table.rows[0].cells[1].text='Quantity';table.rows[0].cells[2].text='Amount'
for name,q,a in [('Alpha','2','123.45'),('Beta','3','678.90')]:
 cells=table.add_row().cells
 for cell,value in zip(cells,[name,q,a]):cell.text=value
doc.save(out/'office.docx')
wb=Workbook();ws=wb.active;ws.title='Audit';ws.append(['BENTO SHEET AUDIT',None,None]);ws.append(['Item','Quantity','Amount']);ws.append(['Alpha',2,123.45]);ws.append(['Beta',3,678.90]);ws.append(['Total',5,802.35]);ws.column_dimensions['A'].width=27;ws.column_dimensions['B'].width=18;ws.column_dimensions['C'].width=18;ws.sheet_properties.pageSetUpPr.fitToPage=True;ws.page_setup.orientation='landscape';ws.page_setup.paperSize=ws.PAPERSIZE_A4;ws.page_setup.fitToWidth=1;ws.page_setup.fitToHeight=1;ws.print_area='A1:C5';wb.save(out/'office.xlsx')
prs=Presentation()
for i in range(2):
 slide=prs.slides.add_slide(prs.slide_layouts[1]);slide.shapes.title.text=f'BENTO SLIDE AUDIT {i+1}';slide.placeholders[1].text=f'PowerPoint conversion text 7429\nPage {i+1} content must remain visible.'
prs.save(out/'office.pptx')
(out/'expected.json').write_text(json.dumps({'english_ocr':english,'hungarian_ocr':hungarian,'chinese_ocr':chinese if noto.exists() and noto.stat().st_size>1_000_000 else [],'redact_remove':'CONFIDENTIAL-REMOVE-7429','redact_keep':'PUBLIC-KEEP-5318'},ensure_ascii=False,indent=2)+'\n')
print(json.dumps({p.name:p.stat().st_size for p in out.iterdir() if p.is_file()},ensure_ascii=False,indent=2))
