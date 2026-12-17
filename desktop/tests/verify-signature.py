from pathlib import Path
import sys,json,subprocess,os
from pypdf import PdfReader
path=Path(sys.argv[1]);out=Path(sys.argv[2]);reader=PdfReader(path)
signatures=[f['/V'] for f in (reader.get_fields() or {}).values() if f.get('/FT')=='/Sig' and f.get('/V')]
if not signatures:raise ValueError('No PDF signature field')
sig=signatures[0];ranges=list(map(int,sig['/ByteRange']));data=path.read_bytes()
assert ranges[0]==0 and ranges[1]<ranges[2] and ranges[2]+ranges[3]==len(data)
content=data[ranges[0]:ranges[0]+ranges[1]]+data[ranges[2]:ranges[2]+ranges[3]];der=bytes(sig['/Contents'])
if der[1]&0x80:
 count=der[1]&0x7f;size=int.from_bytes(der[2:2+count],'big');der=der[:2+count+size]
else:der=der[:2+der[1]]
(out/'signature.der').write_bytes(der);(out/'signature-content.bin').write_bytes(content)
command=[os.environ.get('BENTOPDF_OPENSSL','openssl'),'cms','-verify','-binary','-inform','DER','-in',str(out/'signature.der'),'-content',str(out/'signature-content.bin'),'-noverify','-out',str(out/'verified-content.bin')]
good=subprocess.run(command,capture_output=True)
(out/'signature-content.bin').write_bytes(content[:50]+bytes([content[50]^1])+content[51:]);bad=subprocess.run(command,capture_output=True)
print(json.dumps({'integrityVerified':good.returncode==0,'tamperedRejected':bad.returncode!=0,'selfSignedTestCertificate':True,'trustedPublicCA':False,'byteRange':ranges,'verifier':'OpenSSL CMS','verificationMessage':good.stderr.decode(errors='replace')}))
