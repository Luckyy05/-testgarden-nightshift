"""Encode local demo frames with the built-in Windows H.264 sink writer."""
import ctypes as c
from pathlib import Path
from uuid import UUID

p, u, q = c.c_void_p, c.c_uint32, c.c_int64
ref = c.byref
mf, rw = c.oledll.mfplat, c.oledll.mfreadwrite
c.oledll.ole32.CoInitializeEx(None, 0)
mf.MFStartup(0x20070, 0)


def guid(value):
    return c.create_string_buffer(UUID(value).bytes_le)


def call(obj, index, *args):
    address = c.cast(obj, c.POINTER(c.POINTER(p)))[0][index]
    fun = c.WINFUNCTYPE(c.HRESULT, p, *[type(a) if isinstance(a, (u,q,p)) else p for a in args])
    fun(address)(obj, *args)


def video(codec):
    media = p()
    mf.MFCreateMediaType(ref(media))
    call(media, 24, guid("48eba18e-f8c9-4687-bf11-0a74c9f96a8f"), guid("73646976-0000-0010-8000-00aa00389b71"))
    call(media, 24, guid("f7e34c9a-42e8-4714-b74b-cb29d72c35e5"), guid(codec+"-0000-0010-8000-00aa00389b71"))
    call(media, 21, guid("e2724bb8-e676-4806-b4b2-a8d6efb44ccd"), u(2))
    for key, a, b in [("1652c33d-d6b2-4012-b834-72030849a37d",1280,720),
                      ("c459a2e8-3d2c-4e44-b132-fee5156c7bb0",10,1),
                      ("c6376a1e-8d0a-4027-be45-6d9a0ad39bb6",1,1)]:
        call(media, 22, guid(key), q((a<<32)|b))
    return media


folder = Path(".testgarden/release").resolve()
writer, stream = p(), u()
rw.MFCreateSinkWriterFromURL(str(folder/"TestGarden.mp4"), None, None, ref(writer))
out = video("34363248")
call(out, 21, guid("20332624-fb0d-4d9e-bd0d-cbf6786c102e"), u(1800000))
call(writer, 3, out, ref(stream))
source = video("00000016")
call(writer, 4, stream, source, p())
call(writer, 5)
tick = 0
for i, duration in enumerate([8,8,8,8,8,8,7],1):
    bmp = (folder/"frames"/f"{i}.bmp").read_bytes()
    data = bmp[int.from_bytes(bmp[10:14],"little"):]
    assert len(data) == 1280*720*4
    for _ in range(duration*10):
        buffer, sample, ptr = p(), p(), p()
        mf.MFCreateMemoryBuffer(len(data),ref(buffer))
        call(buffer,3,ref(ptr),p(),p())
        c.memmove(ptr,data,len(data))
        call(buffer,4)
        call(buffer,6,u(len(data)))
        mf.MFCreateSample(ref(sample))
        call(sample,42,buffer)
        call(sample,36,q(tick))
        call(sample,38,q(1000000))
        call(writer,6,stream,sample)
        call(sample,2)
        call(buffer,2)
        tick += 1000000
call(writer,11)
for obj in (writer,source,out):
    call(obj,2)
mf.MFShutdown()
print("Encoded seconds",tick/10000000)

