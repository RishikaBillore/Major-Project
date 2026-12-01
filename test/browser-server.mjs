import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const directory=mkdtempSync(join(tmpdir(),'agileflow-browser-'));
const child=spawn(process.execPath,['server.mjs'],{
  stdio:'inherit',env:{...process.env,PORT:'5181',HOST:'127.0.0.1',AGILEFLOW_DATA:directory}
});
for(const signal of ['SIGINT','SIGTERM']) process.on(signal,()=>child.kill(signal));
child.on('exit',code=>{
  rmSync(directory,{recursive:true,force:true});
  process.exit(code??0);
});
