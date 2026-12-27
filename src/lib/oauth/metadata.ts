// The two public documents AI apps read to find out how to sign in (RFC 9728 and RFC 8414).
import { siteUrl } from "@/lib/apiV1/urls";
import { issuer, resourceUrl, SCOPE } from "./config";

export const resourceMetadata = () => ({
  resource: resourceUrl(),
  authorization_servers: [issuer()],
  scopes_supported: [SCOPE],
  bearer_methods_supported: ["header"],
  resource_name: "Clip Dash",
});

export const serverMetadata = () => ({
  issuer: issuer(),
  authorization_endpoint: `${siteUrl()}/oauth/authorize`,
  token_endpoint: `${siteUrl()}/api/oauth/token`,
  revocation_endpoint: `${siteUrl()}/api/oauth/revoke`,
  registration_endpoint: `${siteUrl()}/api/oauth/register`,
  scopes_supported: [SCOPE],
  response_types_supported: ["code"],
  response_modes_supported: ["query"],
  grant_types_supported: ["authorization_code", "refresh_token"],
  code_challenge_methods_supported: ["S256"],
  token_endpoint_auth_methods_supported: ["none"],
  revocation_endpoint_auth_methods_supported: ["none"],
  client_id_metadata_document_supported: true,
  authorization_response_iss_parameter_supported: true,
});
