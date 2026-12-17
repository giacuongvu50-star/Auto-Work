import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { getCACertificates, setDefaultCACertificates } from "node:tls";

/** Load before the first network request. Runtime NODE_EXTRA_CA_CERTS assignments do not load trust. */
export function loadAppCertificates(userData:string):number {
  const files=["ca.pem","local.pem"].map(name=>join(userData,"certs",name)).filter(existsSync);
  if(!files.length)return 0;
  const certificates=files.map(file=>readFileSync(file,"utf8"));
  setDefaultCACertificates([...getCACertificates("default"),...certificates]);
  return files.length;
}
