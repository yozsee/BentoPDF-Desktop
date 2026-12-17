from pathlib import Path
import json,sys
from pypdf import PdfReader
from pypdf.generic import IndirectObject
p=Path(sys.argv[1]);reader=PdfReader(p)
password=sys.argv[2] if len(sys.argv)>2 else None
if reader.is_encrypted:
 unlocked=reader.decrypt(password or '')
 if not unlocked:
  print(json.dumps({'encrypted':True,'unlocked':False}));sys.exit(0)
fields=reader.get_fields() or {}
widgets=[]
for page in reader.pages:
 for ref in page.get('/Annots',[]):
  obj=ref.get_object()
  if obj.get('/Subtype')=='/Widget':widgets.append({'name':str(obj.get('/T',obj.get('/Parent',{}).get_object().get('/T','') if obj.get('/Parent') else '')),'value':str(obj.get('/V','')),'appearance':bool(obj.get('/AP',{}).get('/N'))})
markers=['CONFIDENTIAL-REMOVE-7429','PUBLIC-KEEP-5318']
residual={marker:False for marker in markers}
embedded_fonts=[]
ids={(oid,generation) for generation,entries in reader.xref.items() for oid in entries if oid}
ids.update((oid,0) for oid in reader.xref_objStm)
for oid,generation in ids:
 obj=reader.get_object(IndirectObject(oid,generation,reader))
 data=str(obj).encode('utf-8')
 if hasattr(obj,'get_data'):data+=obj.get_data()
 if hasattr(obj,'get') and obj.get('/Type')=='/FontDescriptor':
  for key in ['/FontFile2','/FontFile3']:
   if obj.get(key):
    stream=obj[key].get_object();program=stream.get_data();header=program[:4]
    valid=header in [b'\x00\x01\x00\x00',b'true',b'ttcf'] if key=='/FontFile2' else (header==b'OTTO' if stream.get('/Subtype')=='/OpenType' else program[:1] in [b'\x01',b'\x02'])
    embedded_fonts.append({'name':str(obj.get('/FontName')),'kind':key,'header':header.hex(),'validHeader':valid})
 for marker in markers:
  residual[marker] |= any(value in data for value in [marker.encode(),marker.encode('utf-16-be'),marker.encode().hex().encode()])
print(json.dumps({'encrypted':reader.is_encrypted,'unlocked':True,'pages':len(reader.pages),'text':'\n'.join(page.extract_text() or '' for page in reader.pages),'fields':{key:{'value':str(value.get('/V','')),'type':str(value.get('/FT',''))} for key,value in fields.items()},'widgets':widgets,'sizes':[[float(p.mediabox.width),float(p.mediabox.height)] for p in reader.pages],'rotations':[p.rotation for p in reader.pages],'residualMarkers':residual,'embeddedFonts':embedded_fonts},ensure_ascii=True))
