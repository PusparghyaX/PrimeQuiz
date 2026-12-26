import React, { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { ArrowLeft, CheckCircle2, ChevronDown, Github, Send } from 'lucide-react';
import { ThemeToggleButton } from '../components/ThemeToggle';
import { apiRequest } from '../api';
import { btnP, card, fieldErr, inp, labelReq } from '../styles/ui';

type Kind = 'privacy' | 'terms' | 'contact';

interface Section {
  heading: string;
  paragraphs: string[];
}

const PRIVACY_SECTIONS: Section[] = [
  {
    heading: '1. Introduction',
    paragraphs: [
      'PrimeQuiz is an online exam platform that helps teachers create exams and students take them through the PrimeQuiz websites and Telegram. This Privacy Policy explains what information we collect, why we collect it, how we use and protect it, and the choices you have. By using PrimeQuiz, you agree to the practices described in this policy.',
    ],
  },
  {
    heading: '2. Information We Collect',
    paragraphs: [
      '2.1 Account information. When you create an account, we collect your name and email address. If you sign in with Google, we receive your name, email address and profile picture from Google.',
      '2.2 Exam content. We store the batches, exams, questions, options, correct answers, marking rules, schedules and diagram images created or uploaded by teachers.',
      '2.3 Student information. When a student takes an exam, we collect the name and roll number entered for the exam, the answers submitted, score, time taken and submission time. If the student joins through Telegram, we receive their Telegram user ID, username and profile photo. If the student signs in with Google, we receive their name, email address and profile picture.',
      '2.4 Uploaded files. When a teacher uploads an exam paper photo, the image is processed to extract questions and diagram images for that teacher\'s exam.',
      '2.5 Technical information. Our systems automatically receive basic technical data such as IP address, browser type, device information and request times. This information is used for security and for keeping the service running.',
    ],
  },
  {
    heading: '3. How We Use Your Information',
    paragraphs: [
      'We use your information only to operate PrimeQuiz. This includes creating and running exams, grading answers, showing results and leaderboards, sending exam notifications, and protecting accounts from misuse. We do not sell your personal information. We do not show advertisements. We do not use advertising trackers.',
    ],
  },
  {
    heading: '4. Exam Paper Photos',
    paragraphs: [
      'Uploaded exam paper photos are processed to extract questions and diagrams. The original full page is never published or shown publicly. The extracted questions and diagrams belong to the teacher\'s account and are shown only as part of that teacher\'s exams.',
    ],
  },
  {
    heading: '5. Student Names and Photos',
    paragraphs: [
      'Student names and profile photos may appear in the results and leaderboard of the exam they took, visible to the teacher and to other students of the same exam. Where no profile photo is available, initials are shown instead.',
    ],
  },
  {
    heading: '6. Who Can See Your Information',
    paragraphs: [
      'Your batches, exams and results are private to your account. Students can see only the exams shared with them and their own results. If a teacher creates a review link for an exam, anyone with that link can view that exam\'s questions, options, correct answers and diagrams. Review links can be revoked at any time.',
      'We do not share your personal information with third parties for marketing. Information may be disclosed only where required by law, or to protect the rights, safety and security of PrimeQuiz and its users.',
    ],
  },
  {
    heading: '7. Cookies and Local Storage',
    paragraphs: [
      'PrimeQuiz uses a secure session cookie to keep you signed in. Your browser may also store your sign in state, guest name and in progress answers so that an exam can be resumed on the same device. We do not use advertising cookies.',
    ],
  },
  {
    heading: '8. Data Retention',
    paragraphs: [
      'We keep your information while your account is active. Deleting an exam removes its questions, diagrams, attempts and results. Deleting your account permanently removes your batches, exams, questions, diagrams and results from our active systems.',
    ],
  },
  {
    heading: '9. Your Rights and Choices',
    paragraphs: [
      'You can update your account information from your profile and settings. You can delete your exams, batches and account at any time. Teachers can remove student attempts from their own exams. If you believe any information about you is incorrect, you may correct it from your account or ask us to correct it.',
    ],
  },
  {
    heading: '10. Children\'s Privacy',
    paragraphs: [
      'PrimeQuiz is used by teachers to conduct exams for their students, who may include minors. Student information is collected only to run the exam shared by the teacher. Teachers are responsible for having appropriate permission from their institution, or from parents or guardians, where required. We do not collect personal information from children for advertising or any unrelated purpose.',
    ],
  },
  {
    heading: '11. Security',
    paragraphs: [
      'Your information is transmitted over encrypted connections. Passwords are never stored in plain text. Access to teacher data is restricted to the owning account, and sensitive tokens are stored only in protected form. While we take reasonable steps to protect your information, no online service can guarantee absolute security.',
    ],
  },
  {
    heading: '12. Changes to This Policy',
    paragraphs: [
      'We may update this Privacy Policy from time to time. The updated version will be posted on this page with a revised last updated date. Continuing to use PrimeQuiz after an update means you accept the revised policy.',
    ],
  },
];

const TERMS_SECTIONS: Section[] = [
  {
    heading: '1. Acceptance of Terms',
    paragraphs: [
      'These Terms and Conditions govern your use of PrimeQuiz, including the teacher website, student website and Telegram Mini App. By creating an account or using PrimeQuiz, you agree to these terms. If you do not agree, please do not use PrimeQuiz.',
    ],
  },
  {
    heading: '2. The Service',
    paragraphs: [
      'PrimeQuiz allows teachers to create batches and online exams, share exam links with students, collect answers, and view results and leaderboards. Students can take exams shared with them and view their own results. We may add, change or remove features at any time to improve the service.',
    ],
  },
  {
    heading: '3. Accounts',
    paragraphs: [
      'You are responsible for keeping your account credentials secure and for all activity under your account. The information you provide must be accurate. You must notify us immediately if you believe your account has been used without your permission. We may suspend or close accounts that misuse the service or violate these terms.',
    ],
  },
  {
    heading: '4. Teacher Responsibilities',
    paragraphs: [
      'Teachers are responsible for the exam content they create, including questions, options, correct answers, marking rules and exam schedules. Teachers are responsible for sharing exam and review links only with the intended students and people. Teachers must have the right to use any content they upload, and must have appropriate permission from their institution, or from parents or guardians, where required for their students.',
    ],
  },
  {
    heading: '5. Student Conduct',
    paragraphs: [
      'Students must take exams honestly and follow the instructions given by their teacher. Students must not attempt to access another student\'s account, answers or results, interfere with an exam, or use PrimeQuiz to cheat or disrupt others.',
    ],
  },
  {
    heading: '6. Acceptable Use',
    paragraphs: [
      'You must not use PrimeQuiz to upload unlawful, harmful, abusive or infringing content, send spam, attempt to break security, overload the service, scrape data, or access data that does not belong to you. We may remove content or restrict accounts that violate this section.',
    ],
  },
  {
    heading: '7. Exam Results',
    paragraphs: [
      'Scores are calculated automatically from submitted answers using the marking rules set by the teacher. Ranks and leaderboards are shown according to the exam settings. If a teacher believes a result is incorrect because of a technical error, they should report it promptly so it can be reviewed.',
    ],
  },
  {
    heading: '8. Your Content',
    paragraphs: [
      'You retain ownership of the exam content you create and upload. By using PrimeQuiz, you give us permission to store, process and display that content only as needed to operate the service for you and your students. We do not claim ownership of your questions or exam material.',
    ],
  },
  {
    heading: '9. Availability',
    paragraphs: [
      'We work to keep PrimeQuiz available and reliable, but we do not guarantee uninterrupted or error free service. Maintenance, updates or technical problems may temporarily affect access. Teachers should keep their own copies of important exam material.',
    ],
  },
  {
    heading: '10. Free Service',
    paragraphs: [
      'PrimeQuiz is currently provided free of charge. We may introduce paid features in the future. If we do, the pricing and conditions will be shown clearly before you are charged anything.',
    ],
  },
  {
    heading: '11. Limitation of Liability',
    paragraphs: [
      'PrimeQuiz is provided on an as is and as available basis. To the maximum extent permitted by law, we are not liable for indirect, incidental or consequential losses arising from your use of the service, including loss of exam data, missed exams or incorrect results. Nothing in these terms limits liability that cannot be limited under applicable law.',
    ],
  },
  {
    heading: '12. Termination',
    paragraphs: [
      'You may stop using PrimeQuiz and delete your account at any time. We may suspend or terminate access if these terms are violated or if the service is discontinued. On account deletion, your batches, exams, questions, diagrams and results are removed from our active systems.',
    ],
  },
  {
    heading: '13. Changes to These Terms',
    paragraphs: [
      'We may update these Terms and Conditions from time to time. The updated version will be posted on this page with a revised last updated date. Continuing to use PrimeQuiz after an update means you accept the revised terms.',
    ],
  },
  {
    heading: '14. Governing Law',
    paragraphs: [
      'These terms are governed by the laws of India. Any dispute arising from the use of PrimeQuiz will be subject to the jurisdiction of the courts of India.',
    ],
  },
];

const FAQS: Array<{ question: string; answer: string }> = [
  {
    question: 'I cannot sign in to my teacher account. What should I do?',
    answer:
      'Check that you are using the same email address or Google account you registered with. If you signed up with email and password, use the forgot password option on the sign in page. If the problem continues, send us a message using the form above with your registered email address.',
  },
  {
    question: 'My students cannot open the exam link. What should I check?',
    answer:
      'Make sure the exam is published and not in draft, and that the exam has started. Check that you shared the correct link for the delivery option you selected, Telegram, Website or Both. Students should open the latest link you shared.',
  },
  {
    question: 'A student submitted the exam but the result is not showing. What should I do?',
    answer:
      'Open the exam results and check both the Leaderboard and Practice tabs. Practice attempts appear under Practice, and attempts still in progress are marked Running. If a submitted result is still missing, send us a message using the form above with the exam code and the student\'s name.',
  },
  {
    question: 'Can I edit an exam after students have taken it?',
    answer:
      'Yes, you can edit questions and settings from the exam edit option. Editing questions or correct answers after attempts have been submitted can change how existing results are understood, so review the results again after making changes.',
  },
  {
    question: 'How do I delete my data?',
    answer:
      'Deleting an exam removes its questions, diagrams, attempts and results. Deleting your account from Settings permanently removes your batches, exams, questions, diagrams and results.',
  },
  {
    question: 'I found a bug or have a feature request. Where do I send it?',
    answer:
      'Send us a message using the form above with a short description. For bugs, include what you were doing, what happened, and the exam name or exam code if your message is about a specific exam.',
  },
];

const TABS: Array<{ kind: Kind; label: string; path: string }> = [
  { kind: 'privacy', label: 'Privacy Policy', path: '/privacy' },
  { kind: 'terms', label: 'Terms and Conditions', path: '/terms' },
  { kind: 'contact', label: 'Contact and Support', path: '/contact' },
];

function FeedbackForm() {
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [problem, setProblem] = useState('');
  const [website, setWebsite] = useState('');
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [status, setStatus] = useState<'idle' | 'sending' | 'sent' | 'error'>('idle');
  const [errorMessage, setErrorMessage] = useState('');

  async function onSubmit(event: React.FormEvent) {
    event.preventDefault();
    const nextErrors: Record<string, string> = {};
    if (!name.trim()) nextErrors.name = 'Please enter your name.';
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())) {
      nextErrors.email = 'Please enter a valid email address.';
    }
    if (problem.trim().length < 10) {
      nextErrors.problem = 'Please describe your problem in at least 10 characters.';
    }
    setErrors(nextErrors);
    if (Object.keys(nextErrors).length > 0) return;

    setStatus('sending');
    setErrorMessage('');
    try {
      await apiRequest('/api/support/feedback', {
        method: 'POST',
        body: JSON.stringify({
          name: name.trim(),
          email: email.trim(),
          problem: problem.trim(),
          website,
        }),
        timeoutMs: 20_000,
      });
      setStatus('sent');
      setName('');
      setEmail('');
      setProblem('');
    } catch (err) {
      setStatus('error');
      setErrorMessage(
        err instanceof Error ? err.message : 'Your message could not be sent. Please try again.'
      );
    }
  }

  if (status === 'sent') {
    return (
      <div className="flex items-start gap-3 rounded-[10px] border border-[var(--accent)]/30 bg-[var(--accent-tint)] px-4 py-3.5">
        <CheckCircle2 className="mt-0.5 h-5 w-5 shrink-0 text-[var(--accent-text)]" />
        <div>
          <p className="text-[14px] font-semibold text-[var(--label)]">Message sent</p>
          <p className="mt-0.5 text-[13.5px] leading-6 text-[var(--label-2)]">
            Thank you. We will reply to your email address as soon as possible.
          </p>
          <button
            type="button"
            onClick={() => setStatus('idle')}
            className="mt-2 text-[13px] font-semibold text-[var(--accent-text)] hover:underline"
          >
            Send another message
          </button>
        </div>
      </div>
    );
  }

  return (
    <form onSubmit={onSubmit} noValidate className="space-y-4">
      <div className="grid gap-4 sm:grid-cols-2">
        <div>
          <label htmlFor="support-name" className={labelReq}>Your name</label>
          <input
            id="support-name"
            className={inp}
            value={name}
            onChange={(e) => setName(e.target.value)}
            maxLength={120}
            autoComplete="name"
            placeholder="Your name"
          />
          {errors.name && <p className={fieldErr}>{errors.name}</p>}
        </div>
        <div>
          <label htmlFor="support-email" className={labelReq}>Your email</label>
          <input
            id="support-email"
            type="email"
            className={inp}
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            maxLength={254}
            autoComplete="email"
            placeholder="you@example.com"
          />
          {errors.email && <p className={fieldErr}>{errors.email}</p>}
        </div>
      </div>
      <div>
        <label htmlFor="support-problem" className={labelReq}>Your problem</label>
        <textarea
          id="support-problem"
          className={inp + ' h-auto min-h-[140px] resize-y py-3 leading-6'}
          value={problem}
          onChange={(e) => setProblem(e.target.value)}
          maxLength={5000}
          placeholder="Describe your problem. Include the exam name or exam code if your message is about a specific exam."
        />
        {errors.problem && <p className={fieldErr}>{errors.problem}</p>}
      </div>
      <input
        type="text"
        value={website}
        onChange={(e) => setWebsite(e.target.value)}
        className="hidden"
        tabIndex={-1}
        autoComplete="off"
        aria-hidden="true"
      />
      {status === 'error' && (
        <p className="rounded-[10px] border border-[var(--crimson)]/25 bg-[var(--crimson-tint)] px-4 py-3 text-[13.5px] font-medium leading-6 text-[var(--crimson)]">
          {errorMessage}
        </p>
      )}
      <button type="submit" disabled={status === 'sending'} className={btnP + ' w-full sm:w-auto'}>
        <Send className="h-4 w-4" />
        {status === 'sending' ? 'Sending...' : 'Send message'}
      </button>
    </form>
  );
}

export function PublicInfoPage({ kind }: { kind: Kind }) {
  const title =
    kind === 'privacy'
      ? 'Privacy Policy'
      : kind === 'terms'
        ? 'Terms and Conditions'
        : 'Contact and Support';

  useEffect(() => {
    const descriptions = {
      privacy: 'PrimeQuiz Privacy Policy. Your batches, exams, diagrams and results are private to your account.',
      terms: 'PrimeQuiz Terms and Conditions for teachers creating and sharing online exams.',
      contact: 'Contact PrimeQuiz support for help with your teacher account and exams.',
    } as const;
    document.title = `PrimeQuiz ${title}`;
    let meta = document.querySelector<HTMLMetaElement>('meta[name="description"]');
    if (!meta) {
      meta = document.createElement('meta');
      meta.name = 'description';
      document.head.appendChild(meta);
    }
    const previous = meta.content;
    meta.content = descriptions[kind];
    const pageUrl = `https://primequiz-teacher.pages.dev/${kind}`;
    const canonical = document.querySelector<HTMLLinkElement>('link[rel="canonical"]');
    const previousCanonical = canonical?.href;
    if (canonical) canonical.href = pageUrl;
    const ogUrl = document.querySelector<HTMLMetaElement>('meta[property="og:url"]');
    const previousOgUrl = ogUrl?.content;
    if (ogUrl) ogUrl.content = pageUrl;
    window.scrollTo(0, 0);
    return () => {
      document.title = 'PrimeQuiz';
      meta.content = previous;
      if (canonical && previousCanonical) canonical.href = previousCanonical;
      if (ogUrl && previousOgUrl) ogUrl.content = previousOgUrl;
    };
  }, [kind, title]);

  const sections = kind === 'privacy' ? PRIVACY_SECTIONS : kind === 'terms' ? TERMS_SECTIONS : [];

  return (
    <div className="min-h-dvh bg-[var(--bg-grouped)]">
      <div className="mx-auto max-w-3xl px-4 py-6 sm:py-10">
        <div className="flex items-center justify-between gap-3">
          <Link to="/" className="flex min-w-0 items-center gap-2.5">
            <img src="/icon.svg" alt="" className="h-9 w-9 shrink-0 rounded-[9px]" draggable={false} />
            <span className="truncate text-[17px] font-bold tracking-[-0.02em] text-[var(--label)]">
              PrimeQuiz
            </span>
          </Link>
          <div className="flex shrink-0 items-center gap-2">
            <Link
              to="/"
              className="inline-flex items-center gap-1.5 text-[13.5px] font-semibold text-[var(--accent-text)] hover:underline"
            >
              <ArrowLeft className="h-4 w-4" /> Back
            </Link>
            <ThemeToggleButton />
          </div>
        </div>

        <nav className="mt-6 grid grid-cols-3 gap-1 rounded-[12px] border border-[var(--border)] bg-[var(--surface)] p-1" aria-label="PrimeQuiz information">
          {TABS.map((tab) => (
            <Link
              key={tab.kind}
              to={tab.path}
              aria-current={kind === tab.kind ? 'page' : undefined}
              className={
                'rounded-[9px] px-2 py-2.5 text-center text-[12.5px] font-semibold leading-tight transition-colors sm:text-[13.5px] ' +
                (kind === tab.kind
                  ? 'bg-[var(--accent-fill)] text-white'
                  : 'text-[var(--label-2)] hover:bg-[var(--surface-hover)] hover:text-[var(--label)]')
              }
            >
              {tab.label}
            </Link>
          ))}
        </nav>

        <main className={card + ' mt-5 px-5 py-6 sm:px-8 sm:py-8'}>
          <h1 className="text-[24px] font-bold tracking-[-0.03em] text-[var(--label)] sm:text-[28px]">
            {title}
          </h1>
          {kind !== 'contact' && (
            <p className="mt-2 text-[13px] leading-6 text-[var(--label-3)]">
              Effective date: 26 December 2026
              <br />
              Last updated: 26 December 2026
            </p>
          )}

          {kind === 'contact' ? (
            <div className="mt-5 space-y-8">
              <p className="text-[14px] leading-7 text-[var(--label-2)]">
                Need help with PrimeQuiz, have a question about your account or exams, or want to
                report a problem? Contact the developer directly using the form below.
              </p>

              <div className="grid gap-3 sm:grid-cols-2">
                <div className="rounded-[12px] border border-[var(--border)] bg-[var(--bg-grouped)] px-4 py-4">
                  <p className="text-[12px] font-semibold uppercase tracking-[0.08em] text-[var(--label-3)]">
                    Developer
                  </p>
                  <p className="mt-1.5 text-[15px] font-semibold text-[var(--label)]">
                    Pusparghya Manna
                  </p>
                </div>
                <a
                  href="https://github.com/PusparghyaX"
                  target="_blank"
                  rel="noreferrer"
                  className="rounded-[12px] border border-[var(--border)] bg-[var(--bg-grouped)] px-4 py-4 transition-colors hover:border-[var(--accent)]/40"
                >
                  <p className="text-[12px] font-semibold uppercase tracking-[0.08em] text-[var(--label-3)]">
                    GitHub
                  </p>
                  <p className="mt-1.5 flex items-center gap-2 text-[15px] font-semibold text-[var(--accent-text)]">
                    <Github className="h-4 w-4" /> PusparghyaX
                  </p>
                </a>
              </div>

              <section>
                <h2 className="text-[17px] font-bold tracking-[-0.02em] text-[var(--label)]">
                  Send a message
                </h2>
                <p className="mb-4 mt-1.5 text-[13.5px] leading-6 text-[var(--label-2)]">
                  Include your registered email address, the exam name or exam code if your
                  question is about a specific exam, and a short description of the problem.
                </p>
                <FeedbackForm />
              </section>

              <section>
                <h2 className="text-[17px] font-bold tracking-[-0.02em] text-[var(--label)]">
                  Frequently Asked Questions
                </h2>
                <div className="mt-4 overflow-hidden rounded-[14px] border border-[var(--border)] bg-[var(--bg-grouped)]">
                  {FAQS.map((faq, index) => (
                    <details
                      key={faq.question}
                      open={index === 0}
                      className="group border-b border-[var(--border)] last:border-b-0"
                    >
                      <summary className="flex cursor-pointer list-none items-center justify-between gap-4 px-4 py-4 text-[14.5px] font-semibold leading-6 text-[var(--label)] transition-colors hover:bg-[var(--surface-hover)] sm:px-5 [&::-webkit-details-marker]:hidden">
                        <span>{faq.question}</span>
                        <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full border border-[var(--border)] bg-[var(--surface)] text-[var(--accent-text)] transition-transform duration-200 group-open:rotate-180">
                          <ChevronDown className="h-4 w-4" />
                        </span>
                      </summary>
                      <div className="border-t border-[var(--border)] bg-[var(--surface)] px-4 py-4 sm:px-5">
                        <p className="text-[13.5px] leading-7 text-[var(--label-2)]">
                          {faq.answer}
                        </p>
                      </div>
                    </details>
                  ))}
                </div>
              </section>

              <section>
                <h2 className="text-[17px] font-bold tracking-[-0.02em] text-[var(--label)]">
                  Response Time
                </h2>
                <p className="mt-1.5 text-[13.5px] leading-6 text-[var(--label-2)]">
                  We read every message and reply as soon as possible. Support is provided
                  directly by the developer, so replies may take some time during busy periods.
                </p>
              </section>
            </div>
          ) : (
            <div className="mt-6 space-y-6">
              {sections.map((section) => (
                <section key={section.heading}>
                  <h2 className="text-[15.5px] font-bold tracking-[-0.015em] text-[var(--label)]">
                    {section.heading}
                  </h2>
                  {section.paragraphs.map((paragraph) => (
                    <p
                      key={paragraph.slice(0, 48)}
                      className="mt-1.5 text-[13.5px] leading-7 text-[var(--label-2)]"
                    >
                      {paragraph}
                    </p>
                  ))}
                </section>
              ))}
            </div>
          )}
        </main>

        <footer className="px-2 pb-2 pt-6 text-center">
          <p className="text-[13px] font-medium text-[var(--label-2)]">
            Built &amp; Maintained by Pusparghya Manna
          </p>
        </footer>
      </div>
    </div>
  );
}
