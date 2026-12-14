// An upload handler with neither a size limit nor a file-type check in the same file.
import { codeFiles, stripped, lineOf, memo, familyOf } from './_shared.mjs';

const UPLOADERS = [
  ['multer', /\bmulter\s*\(/, 'js'],
  ['formidable', /\bformidable\s*\(|new\s+(?:formidable\.)?IncomingForm\s*\(/, 'js'],
  ['busboy', /\b[Bb]usboy\s*\(/, 'js'],
  ['request.files', /\brequest\.files\b/, 'py'],
  ['UploadFile', /:\s*UploadFile\b|List\[UploadFile\]/, 'py'],
  ['request.FILES', /\brequest\.FILES\b/, 'py'],
  ['$_FILES', /\$_FILES\s*\[/, 'php'],
  ['$request->file', /\$request->file\s*\(|->hasFile\s*\(/, 'php'],
  ['IFormFile', /\bIFormFile\b/, 'cs'],
  ['ActiveStorage', /\.attach\s*\(\s*params\b/, 'rb'],
  ['FormFile', /\.FormFile\s*\(|\.MultipartForm\b/, 'go'],
];
const CHECK = /limits?\s*[:=]|fileSize|maxFileSize|max_?file_?size|maxSize|max_?size|MAX_CONTENT_LENGTH|MAX_UPLOAD|MAX_FILE|maxBodyLength|max_upload|RequestSizeLimit|RequestFormLimits|MultipartBodyLengthLimit|MaxRequestBodySize|ParseMultipartForm|MaxBytesReader|\.size\s*[<>]|\.Length\s*[<>]|\['size'\]|\["size"\]|content_?type|ContentType|mimetype|mime|fileFilter|filter\s*:|ALLOWED|allowed_?(?:extensions|types|files?|mimes?)|allowedTypes|extname|\.endswith\s*\(|GetExtension|pathinfo|finfo|getimagesize|exif_imagetype|validate|validator|mimes:|max:\d|FileExtensionValidator|content_type|imghdr|magic\.|file-type|fileTypeFromBuffer/i;

export default {
  id: 'file-upload-unchecked',
  category: 'security',
  severity: 'low',
  run(h) {
    // project-wide limits that cover every upload (Flask, Django, ASP.NET, PHP ini)
    const globalLimit = memo(h, 'uploadGlobalLimit', () => codeFiles(h).some((p) => /MAX_CONTENT_LENGTH|DATA_UPLOAD_MAX_MEMORY_SIZE|FILE_UPLOAD_MAX_MEMORY_SIZE|MultipartBodyLengthLimit|MaxRequestBodySize|upload_max_filesize|client_max_body_size/.test(stripped(h, p)))
      || h.ctx.paths.some((p) => /\.(ini|conf|htaccess|json|ya?ml|toml)$/.test(p) && /upload_max_filesize|client_max_body_size|maxRequestLength|MAX_CONTENT_LENGTH/.test(h.ctx.read(p) || '')));
    const out = [];
    for (const p of codeFiles(h)) {
      const f = familyOf(p);
      const lang = f === 'sfc' ? 'js' : f === 'c' ? (/\.cs$/.test(p) ? 'cs' : /\.go$/.test(p) ? 'go' : '') : f;
      const t = stripped(h, p);
      for (const [lib, re, l] of UPLOADERS) {
        if (l !== lang) continue;
        const m = re.exec(t);
        if (!m) continue;
        if (CHECK.test(t)) break;
        if (globalLimit && (lang === 'py' || lang === 'cs' || lang === 'php')) break;
        out.push({ file: p, line: lineOf(h, p, m.index), params: { lib } });
        break;
      }
    }
    return out;
  },
};
