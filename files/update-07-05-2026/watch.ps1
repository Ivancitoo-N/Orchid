$r = [Net.Http.WebRequest]::Create('http://localhost:3001/api/stream/movu1xf0syfn')
$r.Method = 'GET'
$resp = $r.GetResponse()
$sr = [IO.StreamReader]::new($resp.GetResponseStream())
while (-not $sr.EndOfStream) {
    $line = $sr.ReadLine()
    if ($line -match 'data:') {
        $line -replace 'data: ', ''
    }
}