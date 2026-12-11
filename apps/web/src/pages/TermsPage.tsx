/**
 * The public terms of service at /terms. Discord's app verification asks for
 * a link to it, set in the developer portal beside the privacy policy's. It is
 * routed outside the dashboard, so it loads without signing in, and it is
 * linked from the footer, the About dialog and the privacy policy.
 *
 * Keep it in step with how the app behaves (docs/behaviour.md) and with the
 * privacy policy, which it defers to on data. Wording changes are approved by
 * the maintainer.
 *
 * The provider is Dynamic Solutions, matching the privacy policy's contact,
 * by the maintainer's decision (2026-12-11), even though the copyright holder
 * is the owner personally (branding standard); do not "correct" one to match
 * the other.
 */
// React in scope: the root test runner compiles .tsx with the classic JSX transform.
import React from 'react'
import { Link, List, ListItem, Typography } from '@mui/joy'
import {
  DocumentSection as Section,
  PublicDocumentPage,
} from '../components/PublicDocumentPage'
import { productLinks } from '../lib/productLinks'

/** The contact for questions about these terms (the company address, D-017). */
const contactEmail = 'contact@dynamic-solutions.ca'
const lastUpdated = '11 December 2026'

const contactLink = <Link href={`mailto:${contactEmail}`}>{contactEmail}</Link>

/** One bullet of the acceptable-use list. */
function Rule({ children }: { children: React.ReactNode }) {
  return (
    <ListItem>
      <Typography level="body-md">{children}</Typography>
    </ListItem>
  )
}

export function TermsPage() {
  const privacyLink = productLinks.privacyPolicy ? (
    <Link href={productLinks.privacyPolicy}>privacy policy</Link>
  ) : (
    'privacy policy'
  )

  return (
    <PublicDocumentPage
      title="Terms of service"
      tabTitle={"Game's Up! • Terms"}
      subtitle={`Last updated ${lastUpdated}`}
    >
      <Typography level="body-md">
        These terms cover your use of Game&apos;s Up!, the web app at
        gamesup.app and its Discord bot, provided by Dynamic Solutions. By
        signing in or using the bot, you agree to them. If you do not agree,
        please do not use Game&apos;s Up!.
      </Typography>

      <Section title="Who can use it">
        <Typography level="body-md">
          Game&apos;s Up! works through your Discord account, so you must be
          allowed to use Discord where you live and meet Discord&apos;s minimum
          age. Discord&apos;s own Terms of Service and Community Guidelines
          still apply to everything you do in Discord, including with our bot.
        </Typography>
      </Section>

      <Section title="Your account and what you add">
        <Typography level="body-md">
          You are responsible for what you do with your account: the games you
          add, the people you add as friends, and the calls to play you send,
          including their titles and notes. You keep ownership of what you add,
          and you let us store and show it to the people the app shows it to
          (your friends, your network and the people a call goes to) so the app
          can work.
        </Typography>
      </Section>

      <Section title="Acceptable use">
        <Typography level="body-md">
          When you use Game&apos;s Up!, do not:
        </Typography>
        <List marker="disc" sx={{ '--ListItem-paddingY': '2px' }}>
          <Rule>
            send calls to play, invites or notes that harass, threaten, spam or
            mislead people, or that break Discord&apos;s rules;
          </Rule>
          <Rule>
            use the bot or the app to contact people who have muted, blocked or
            stopped invites from you;
          </Rule>
          <Rule>
            try to get into accounts, data or parts of the service that are not
            yours, or disrupt the service for others;
          </Rule>
          <Rule>
            scrape the service or use it in automated ways it does not offer.
          </Rule>
        </List>
        <Typography level="body-md">
          We may remove content, limit features, or suspend or close an account
          that breaks these terms, and remove the bot from a server where it is
          misused.
        </Typography>
      </Section>

      <Section title="Your privacy">
        <Typography level="body-md">
          What we collect, why, and how long we keep it is in the {privacyLink}.
          It is part of these terms.
        </Typography>
      </Section>

      <Section title="The service">
        <Typography level="body-md">
          Game&apos;s Up! is free. It depends on Discord, Steam and other
          services we do not control, and we may change, pause or stop any part
          of it at any time. It is provided as is, without warranties of any
          kind: we do our best, but we cannot promise it will always be
          available, that every notification arrives, or that the information it
          shows is complete or correct.
        </Typography>
        <Typography level="body-md">
          To the extent the law allows, Dynamic Solutions is not liable for any
          indirect or consequential loss, or for any loss arising from a missed
          game, message or notification, from your use of the service.
        </Typography>
      </Section>

      <Section title="Ending your use">
        <Typography level="body-md">
          You can stop using Game&apos;s Up! at any time, remove the bot from a
          server you manage, and ask us to delete your account as the{' '}
          {privacyLink} describes.
        </Typography>
      </Section>

      <Section title="Changes to these terms">
        <Typography level="body-md">
          We may update these terms. The date at the top says when they last
          changed, and continuing to use Game&apos;s Up! after a change means
          you accept it.
        </Typography>
      </Section>

      <Section title="Law">
        <Typography level="body-md">
          These terms are governed by the laws of the Province of Ontario and
          the federal laws of Canada that apply there.
        </Typography>
      </Section>

      <Section title="Contact">
        <Typography level="body-md">
          Questions about these terms: {contactLink}.
        </Typography>
      </Section>
    </PublicDocumentPage>
  )
}
