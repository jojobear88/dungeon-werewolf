# Converts the finished cards (cards_v2) into small JPEGs for the web app, plus PWA icons from the card back.
Add-Type -AssemblyName System.Drawing
$src = Join-Path $PSScriptRoot ".."
$dst = Join-Path $PSScriptRoot "public\cards"
$enc = [System.Drawing.Imaging.ImageCodecInfo]::GetImageEncoders() | Where-Object { $_.MimeType -eq 'image/jpeg' }
$ep = New-Object System.Drawing.Imaging.EncoderParameters 1
$ep.Param[0] = New-Object System.Drawing.Imaging.EncoderParameter ([System.Drawing.Imaging.Encoder]::Quality), 84L
function Save-Resized($in, $out, $w, $h) {
  $im = [System.Drawing.Image]::FromFile($in)
  $b = New-Object System.Drawing.Bitmap $w, $h
  $g = [System.Drawing.Graphics]::FromImage($b); $g.InterpolationMode = 'HighQualityBicubic'; $g.PixelOffsetMode = 'HighQuality'
  $g.DrawImage($im, 0, 0, $w, $h); $g.Dispose(); $im.Dispose()
  $b.Save($out, $enc, $ep); $b.Dispose()
}
Get-ChildItem $src -Filter *.png | Where-Object { $_.Name -notlike '_*' } | ForEach-Object {
  $slug = ($_.BaseName.ToLower() -replace '^the ', '' -replace '[^a-z0-9]+', '-').Trim('-')
  Save-Resized $_.FullName (Join-Path $dst "$slug.jpg") 512 763
}
# icons: square crop around the wolf emblem of the card back
$back = [System.Drawing.Image]::FromFile((Join-Path $src "Back.png"))
foreach ($s in 192, 512) {
  $b = New-Object System.Drawing.Bitmap $s, $s; $g = [System.Drawing.Graphics]::FromImage($b); $g.InterpolationMode = 'HighQualityBicubic'
  $g.DrawImage($back, (New-Object System.Drawing.Rectangle 0, 0, $s, $s), (New-Object System.Drawing.Rectangle 162, 415, 700, 700), 'Pixel'); $g.Dispose()
  $b.Save((Join-Path $PSScriptRoot "public\icons\icon-$s.png"), [System.Drawing.Imaging.ImageFormat]::Png); $b.Dispose()
}
$back.Dispose()
