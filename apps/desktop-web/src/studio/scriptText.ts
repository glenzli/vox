// CodeMirror positions count every line ending as one UTF-16 unit. The Rust
// proposal boundary counts units of the stored script, including CRLF.
export const logicalText = (source:string) => source.replace(/\r\n?/g,'\n');

export function sourceOffset(source:string, logicalOffset:number) {
  let extra=0;
  for(let i=0;i<logicalOffset+extra;i++){
    if(source[i]==='\r'&&source[i+1]==='\n'){extra++;i++;}
  }
  return logicalOffset+extra;
}

export function insertionEnding(source:string) {return source.match(/\r\n|\r|\n/)?.[0]??'\n';}
