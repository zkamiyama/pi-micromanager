"""Read a bounded owner attachment without running macros or resolving links."""
import array
import math
import base64
import io
import json
import os
import re
import wave
import resource
import subprocess
import sys
import xml.etree.ElementTree as ET
import zipfile

resource.setrlimit(resource.RLIMIT_AS, (768 << 20, 768 << 20))
resource.setrlimit(resource.RLIMIT_CPU, (45, 50))
resource.setrlimit(resource.RLIMIT_FSIZE, (16 << 20, 16 << 20))
kind = sys.argv[1]
offset = int(sys.argv[2]) if kind != "astra" and len(sys.argv) > 2 else None
data = sys.stdin.buffer.read(16 << 20)
frames = []


def run(args, source, timeout=12):
    return subprocess.run(args, input=source, stdout=subprocess.PIPE,
                          stderr=subprocess.DEVNULL, timeout=timeout, check=True).stdout


def office():
    archive = zipfile.ZipFile(io.BytesIO(data))
    if len(archive.filelist) > 2000 or sum(i.file_size for i in archive.filelist) > 32 << 20:
        raise ValueError()
    def xml(name):
        raw = archive.read(name)
        if b'<!' in raw or b'\0' in raw:
            raise ValueError()
        return ET.fromstring(raw)
    if kind == 'xlsx':
        shared = []
        if 'xl/sharedStrings.xml' in archive.namelist():
            shared = [''.join(x.itertext()) for x in xml('xl/sharedStrings.xml')]
        for name in sorted(archive.namelist()):
            if name.startswith('xl/worksheets/sheet') and name.endswith('.xml'):
                yield name
                for row in xml(name).findall('.//{*}row'):
                    cells = []
                    for cell in row.findall('{*}c'):
                        value = cell.findtext('{*}v', '')
                        if cell.get('t') == 's':
                            value = shared[int(value)]
                        elif cell.get('t') == 'inlineStr':
                            value = ''.join(cell.itertext())
                        elif cell.find('{*}f') is not None:
                            value += ' [formula: ' + cell.findtext('{*}f', '') + ']'
                        cells.append(cell.get('r', '') + '=' + value)
                    yield '\t'.join(cells)
    else:
        names = ['word/document.xml'] if kind == 'docx' else sorted(
            n for n in archive.namelist() if n.startswith('ppt/slides/slide') and n.endswith('.xml'))
        for name in names:
            for p in xml(name).findall('.//{*}p'):
                yield ''.join(x.text or '' for x in p.findall('.//{*}t'))


def ffmpeg(args, *, probe=False, timestamps=False):
    # MP4 metadata is often at the end of the file. A seekable in-memory
    # descriptor lets FFmpeg read it without access to file or URL protocols.
    protocols = run(['ffmpeg', '-protocols'], b'').split()
    url = 'fd:' if b'fd' in protocols else 'pipe:0'
    cmd = ['ffprobe' if probe else 'ffmpeg', '-v', 'info' if timestamps else 'error', '-threads', '1', '-protocol_whitelist', 'fd,pipe',
                '-format_whitelist', 'mov,mp4,m4a,3gp,3g2,mj2,matroska,webm,mp3,wav,flac,aac,ogg,png_pipe,jpeg_pipe,webp_pipe,gif,image2pipe',
                '-i', url] + (args if probe else ['-threads', '1'] + args + ['pipe:1'])
    with os.fdopen(os.memfd_create('attachment'), 'w+b') as stream:
        stream.write(data)
        stream.seek(0)
        result = subprocess.run(cmd, stdin=stream, stdout=subprocess.PIPE,
                                stderr=subprocess.PIPE if timestamps else subprocess.DEVNULL,
                                timeout=15, check=True)
        if timestamps:
            stamps = re.findall(rb'\[Parsed_showinfo_[^\]]+\]\s+n:\s*\d+.*?pts_time:([0-9.e+-]+)', result.stderr)
            return result.stdout, [float(x) for x in stamps]
        return result.stdout


def astra_read(request):
    info = json.loads(ffmpeg(['-of', 'json', '-show_entries',
        'format=duration:stream=codec_type,width,height,avg_frame_rate,duration:stream_side_data=rotation'], probe=True))
    video = next(x for x in info['streams'] if x['codec_type'] == 'video')
    width, height = video['width'], video['height']
    if any(int(x.get('rotation', 0)) % 180 for x in video.get('side_data_list', [])):
        width, height = height, width
    numerator, denominator = map(int, video['avg_frame_rate'].split('/'))
    duration = float(info.get('format', {}).get('duration', video.get('duration', 0)))
    sound = any(s['codec_type'] == 'audio' for s in info['streams'])
    if not 0 < duration or not math.isfinite(duration) or not numerator or not denominator:
        raise ValueError()
    if request['metadata']:
        return dict(width=width, height=height, duration_seconds=duration,
                    source_fps=numerator / denominator, has_audio=sound)
    start, end = request['start'], min(request['end'], duration)
    if start >= end:
        raise ValueError()
    result = {}
    if 'fps' in request:
        rate = request['fps']
        x, y, w, h = request.get('crop', [0, 0, width, height])
        if x + w > width or y + h > height:
            raise ValueError()
        # Keep source timestamps. Sampling with an fps filter would invent
        # duplicate frames on variable-rate recordings.
        select = f"select='gte(t,{start})*lt(t,{end})*(isnan(prev_selected_t)+gt(floor((t-{start})*{rate}),floor((prev_selected_t-{start})*{rate})))'"
        filters = [select, f'crop={w}:{h}:{x}:{y}:exact=1',
                   f"scale={request['width']}:{request['height']}", 'showinfo']
        raw, times = ffmpeg(['-an', '-vf', ','.join(filters), '-vsync', 'vfr',
                             '-t', str(end), '-frames:v', '32', '-f', 'image2pipe',
                             '-vcodec', 'mjpeg'], timestamps=True)
        pictures = raw.split(b'\xff\xd9')[:-1]
        if not pictures or len(times) < len(pictures):
            raise ValueError()
        out = []
        for stamp, part in zip(times, pictures):
            if stamp < start or stamp >= end or (out and stamp <= out[-1]['timestamp_seconds']):
                raise ValueError()
            url = 'data:image/jpeg;base64,' + base64.b64encode(part + b'\xff\xd9').decode()
            out.append(dict(timestamp_seconds=stamp, image_url=url))
        result['frames'] = out
    if request['audio'] and sound:
        pcm = ffmpeg(['-ss', str(start), '-t', str(end-start), '-vn', '-ac', '1',
                      '-ar', '16000', '-f', 's16le'])
        if len(pcm) < 400:
            raise ValueError()
        clip = io.BytesIO()
        with wave.open(clip, 'wb') as wav:
            wav.setparams((1, 2, 16000, 0, 'NONE', ''))
            wav.writeframes(pcm)
        result['audio'] = dict(start_seconds=start,
            audio_url='data:audio/wav;base64,' + base64.b64encode(clip.getvalue()).decode())
    if not result:
        raise ValueError()
    return result


if kind == 'astra':
    print(json.dumps(astra_read(json.loads(sys.argv[2])), allow_nan=False))
    sys.exit(0)

if kind in ('docx', 'pptx', 'xlsx'):
    text = '\n'.join(office())[offset or 0:]
elif kind == 'pdf':
    page = (offset or 0) + 1
    text = run(['pdftotext', '-f', str(page), '-l', str(page if offset is not None else 50), '-layout', '-', '-'], data).decode()
    if text.strip():
        text = ('PDF page %s' % page if offset is not None else 'PDF text (first 50 pages at most)') + '\n' + text
elif kind.startswith('audio/'):
    pcm = ffmpeg(['-ss', str(offset or 0), '-t', '60', '-ac', '1', '-ar', '16000', '-f', 's16le'])
    if not pcm:
        raise ValueError()
    text = 'Decoded %.1fs (up to 60s). No transcript available. Do not infer speech.' % (len(pcm)/32000)
    samples = array.array('h', pcm)
    levels = []
    for pos in range(0, len(samples), 16000):
        chunk = samples[pos:pos+16000]
        rms = math.sqrt(sum(x*x for x in chunk)/len(chunk))
        levels.append(round(20 * math.log10(max(1, rms)/32768), 1))
    text += ' Per-second RMS in dBFS from %ss: %s' % (offset or 0, levels)
    model = os.environ.get('MM_WHISPER_MODEL')
    if model:
        wav = run(['ffmpeg', '-f', 's16le', '-ar', '16000', '-ac', '1', '-i', '-', '-f', 'wav', '-'], pcm)
        text = 'Transcript (60s from %ss): ' % (offset or 0) + run(['/usr/local/bin/whisper-cli', '-m', model, '-l', 'auto', '-nt', '-f', '-'], wav, 65).decode()
else:
    video = kind.startswith('video/')
    scale = "scale='min(1280,iw)':'min(1280,ih)':force_original_aspect_ratio=decrease"
    raw = ffmpeg((['-ss', str(offset)] if video and offset is not None else []) + ['-vf', ("select='not(mod(n,60))'," if video and offset is None else '') + scale,
                  '-vsync', 'vfr', '-frames:v', '3' if video and offset is None else '1', '-f', 'image2pipe', '-vcodec', 'mjpeg'])
    text = 'Video samples every 60 frames, up to 3, no audio.' if video else 'Still image.'
    if video and offset is not None:
        text = 'Video frame near %ss' % offset
    for part in raw.split(b'\xff\xd9')[:-1]:
        frame = part + b'\xff\xd9'
        frames.append(base64.b64encode(frame).decode())
        try:
            ocr = run(['tesseract', 'stdin', 'stdout', '-l', 'eng+jpn'], frame, 5).decode().strip()
            if ocr:
                text += '\nOCR: ' + ocr
        except (OSError, subprocess.SubprocessError):
            pass
    if not frames:
        raise ValueError()
if not text.strip():
    raise ValueError()
print(json.dumps(dict(text=text[:24001], frames=frames)))
