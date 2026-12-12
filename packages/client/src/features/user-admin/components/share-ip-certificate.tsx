// The Share card's IP certificate block (D275): the offer, the order in progress, the https address while it serves, or
// the failure that left plain http alone. Only local mode can take a certificate, so every other mode gets no block.

import type { AuthMode, IpCertificateSetting, IpCertificateStatus } from "@orb/contracts/identity";
import { Button } from "@orb/ui/button";
import { CopyButton } from "@orb/ui/copy-button";
import { Row, Stack } from "@orb/ui/layout";
import { Text } from "@orb/ui/text";
import type { Tone } from "@orb/ui/tokens";
import type { ComponentProps, ReactElement } from "react";
import { StatusChip } from "#components";
import { useInvalidation, useTRPC } from "#data";
import { RETRY_NAME, rethrowUnlessTrpcFailure, timeLib } from "#lib";
import { useIpCertificateForm } from "../hooks/use-ip-certificate-form.ts";
import { useDisableIpCertificate, useEnableIpCertificate } from "../hooks/use-share-mutations.ts";
import type { IpCertificateFormValues } from "../lib/share-model.ts";
import { IP_CERTIFICATE_FORM_DEFAULTS, ipCertificateFailureGuidance, ipCertificateRefusal } from "../lib/share-model.ts";
import { ShareProse, ShareWarningText } from "./share-prose.tsx";

const PORT_MIN = 1;
const PORT_MAX = 65_535;

const STATE_BADGE: Record<
  IpCertificateStatus["state"],
  { readonly label: string; readonly tone: Extract<Tone, "success" | "info" | "neutral" | "destructive"> }
> = {
  off: { label: "Off", tone: "neutral" },
  obtaining: { label: "Getting a certificate", tone: "info" },
  active: { label: "https on", tone: "success" },
  failed: { label: "Plain http only", tone: "destructive" },
};

// The offer's three uses: a first order, a retry of the order that failed, and a change to the address an active certificate covers.
const OFFER_KINDS = ["new", "retry", "change"] as const;
type OfferKind = (typeof OFFER_KINDS)[number];

// A retry is the one offer the card leads with.
const OFFER_VARIANT = {
  new: "outline",
  retry: "solid",
  change: "outline",
} as const satisfies Readonly<Record<OfferKind, ComponentProps<typeof Button>["variant"]>>;

const OFFER_SUBMIT_LABEL: Record<OfferKind, string> = {
  new: "Get a certificate",
  retry: RETRY_NAME,
  change: "Change address",
};

function offerKind(initial: IpCertificateSetting | null, changing: boolean): OfferKind {
  if (initial === null) {
    return "new";
  }
  return changing ? "change" : "retry";
}

function httpAddress(address: string): string {
  return address.includes(":") ? `http://[${address}]` : `http://${address}`;
}

export interface ShareIpCertificateProps {
  /** Undefined until `/api/auth/config` lands; the offer waits for it. */
  readonly mode: AuthMode | undefined;
  readonly certificate: IpCertificateStatus;
}

/** The block, keyed on the certificate's state; nothing outside local mode, or before the mode is known. */
export function ShareIpCertificate({ mode, certificate }: ShareIpCertificateProps): ReactElement | null {
  if (mode !== "local") {
    return null;
  }
  return (
    <Stack gap="field" data-ip-certificate-state={certificate.state}>
      {/* Announced as it changes; the card's own status row stays the one `status` role. */}
      <Row gap="field" align="baseline" wrap={true} aria-live="polite">
        <Text voice="label">HTTPS at your public address</Text>
        <StatusChip status={certificate.state} vocabulary={STATE_BADGE} />
      </Row>
      <CertificateBody certificate={certificate} />
    </Stack>
  );
}

function CertificateBody({ certificate }: { readonly certificate: IpCertificateStatus }): ReactElement {
  if (certificate.state === "off") {
    return <Offer initial={null} />;
  }
  if (certificate.state === "obtaining") {
    return (
      <Stack gap="field">
        <ShareProse>{`Asking Let's Encrypt for a certificate for ${certificate.setting.address}. It checks port 80 through your router, which can take a few minutes.`}</ShareProse>
        <TurnOff />
      </Stack>
    );
  }
  if (certificate.state === "active") {
    return <Active certificate={certificate} />;
  }
  // Only `failed` is left; a new certificate state fails this assignment until it is handled above.
  const failed: Extract<IpCertificateStatus, { state: "failed" }> = certificate;
  return (
    <Stack gap="field">
      <Stack gap="tight" role="note" data-ip-certificate-warning="plain-http" data-ip-certificate-failure={failed.failure.code}>
        <ShareWarningText role="alert">{`No certificate. ${ipCertificateFailureGuidance(failed.failure.code, failed.setting)}`}</ShareWarningText>
        <ShareWarningText>
          {`This server answers over plain http only, so a password typed at ${httpAddress(failed.setting.address)} crosses the internet in clear. Until it works, share through the relay instead.`}
        </ShareWarningText>
        {/* What the server reported, kept for someone who needs the exact words; the line above is what to do. */}
        <ShareProse>{`Details: ${failed.failure.message}`}</ShareProse>
      </Stack>
      <Offer initial={failed.setting} />
      <TurnOff />
    </Stack>
  );
}

function Active({ certificate }: { readonly certificate: Extract<IpCertificateStatus, { state: "active" }> }): ReactElement {
  return (
    <Stack gap="field">
      <ShareProse>Friends sign in over https at the address below, with the password encrypted on the way.</ShareProse>
      <CopyButton text={certificate.url} what={`the https address ${certificate.url}`}>
        <Text voice="code" className="min-inline-0" wrap="word" data-ip-certificate-url={certificate.url}>
          {certificate.url}
        </Text>
      </CopyButton>
      <ShareProse>{`It renews by itself from ${timeLib.formatDateTime(certificate.renewAt)}; this certificate lasts until ${timeLib.formatDateTime(certificate.notAfter)}.`}</ShareProse>
      {certificate.renewalFailure === null ? null : (
        <Stack gap="tight" role="note" data-ip-certificate-warning="renewal-failed">
          <ShareWarningText>{`The last renewal failed: ${certificate.renewalFailure.message}`}</ShareWarningText>
          <ShareProse>{`It tries again by itself. If every try fails, https stops at ${timeLib.formatDateTime(certificate.notAfter)} and only plain http answers.`}</ShareProse>
        </Stack>
      )}
      <Offer initial={certificate.setting} changing={true} />
      <TurnOff />
    </Stack>
  );
}

function TurnOff(): ReactElement {
  const trpc = useTRPC();
  const invalidation = useInvalidation();
  const disable = useDisableIpCertificate({ trpc, invalidation });
  return (
    <Row gap="field" align="center">
      <Button type="button" variant="outline" size="sm" loading={disable.isPending} onClick={(): void => disable.mutate()}>
        Turn off https
      </Button>
    </Row>
  );
}

// The offer: the address and the two ports, the router's forwarding in one sentence, and the one button. A failed
// order reopens it seeded with the setting it tried, so Try again sends the same choice or a corrected one.
function Offer({ initial, changing = false }: { readonly initial: IpCertificateSetting | null; readonly changing?: boolean }): ReactElement {
  const trpc = useTRPC();
  const invalidation = useInvalidation();
  const enable = useEnableIpCertificate({ trpc, invalidation });
  // The mutation owns the answer: a coded refusal lands in `enable.error` below, anything else toasts.
  const save = (values: IpCertificateFormValues): Promise<IpCertificateFormValues> => {
    if (values.httpsPort !== null && values.challengePort !== null) {
      enable.mutate({ address: values.address.trim(), httpsPort: values.httpsPort, challengePort: values.challengePort });
    }
    return Promise.resolve(values);
  };
  const { form } = useIpCertificateForm({ mountKey: `ip-certificate:${initial?.address ?? "new"}`, serverValues: initial ?? undefined, save });
  const refusal = ipCertificateRefusal(enable.error);
  const kind = offerKind(initial, changing);
  return (
    <Stack gap="field" data-ip-certificate-offer={kind}>
      {initial === null ? (
        <ShareProse>
          If your router forwards ports to this machine, this server can get a free Let's Encrypt certificate for your public IP address and renew it every few
          days by itself. Friends then sign in with https, with no relay.
        </ShareProse>
      ) : null}
      <form.AppField name="address">
        {(field): ReactElement => <field.TextField label="Public IP address" placeholder="the WAN address your router shows" autoComplete="off" />}
      </form.AppField>
      <Row gap="field" align="end" wrap={true}>
        <form.AppField name="httpsPort">
          {(field): ReactElement => <field.NumberField label="https port on this machine" min={PORT_MIN} max={PORT_MAX} step={1} />}
        </form.AppField>
        <form.AppField name="challengePort">
          {(field): ReactElement => <field.NumberField label="Challenge port on this machine" min={PORT_MIN} max={PORT_MAX} step={1} />}
        </form.AppField>
      </Row>
      <form.Subscribe selector={(state): IpCertificateFormValues => state.values}>
        {(values): ReactElement => (
          <ShareProse>
            {`On your router, forward port 443 to port ${String(values.httpsPort ?? IP_CERTIFICATE_FORM_DEFAULTS.httpsPort)} on this machine, and port 80 to port ${String(values.challengePort ?? IP_CERTIFICATE_FORM_DEFAULTS.challengePort)}. Port 80 answers only Let's Encrypt's check, and only while a certificate is being issued.`}
          </ShareProse>
        )}
      </form.Subscribe>
      <ShareProse>
        A home network address (192.168.x.x, 10.x.x.x) or a carrier-shared one (100.64.x.x) cannot get a certificate; share through the relay instead. Getting
        one accepts Let's Encrypt's Subscriber Agreement.
      </ShareProse>
      {refusal === null ? null : <ShareProse role="alert">{`https was refused. ${refusal.message}`}</ShareProse>}
      <Row gap="field" align="center">
        <Button
          type="button"
          variant={OFFER_VARIANT[kind]}
          size="sm"
          loading={enable.isPending}
          onClick={(): void => {
            // The save's failure is already said, inline or by the toast; the rethrow carries nothing new.
            form.handleSubmit().catch(rethrowUnlessTrpcFailure);
          }}
        >
          {OFFER_SUBMIT_LABEL[kind]}
        </Button>
      </Row>
    </Stack>
  );
}
