import { lazy, type ComponentType, type ReactNode } from 'react';
import type { Navigate, PageId } from '@/layouts/Sidebar';

type Render = (navigate: Navigate) => ReactNode;

/** Loads a page file on first visit. Every page is a named export. */
function page<M extends Record<K, ComponentType<P>>, K extends string, P extends object = object>(load: () => Promise<M>, name: K) {
  return lazy(async () => ({ default: (await load())[name] as ComponentType<P> }));
}

const Dashboard = lazy(() => import('@/pages/Dashboard').then((m) => ({ default: m.DashboardPage })));
const Activity = lazy(() => import('@/pages/Activity').then((m) => ({ default: m.ActivityPage })));
const Notifications = lazy(() => import('@/pages/Notifications').then((m) => ({ default: m.NotificationsPage })));
const WhatsApp = lazy(() => import('@/pages/WhatsApp').then((m) => ({ default: m.WhatsAppPage })));
const Studio = page(() => import('@/pages/ContentStudio'), 'ContentStudioPage');
const Research = page(() => import('@/pages/ResearchCenter'), 'ResearchCenterPage');
const Ideas = page(() => import('@/pages/Research'), 'ResearchPage');
const Calendar = page(() => import('@/pages/Calendar'), 'CalendarPage');
const Scheduled = page(() => import('@/pages/ScheduledPosts'), 'ScheduledPostsPage');
const Media = page(() => import('@/pages/MediaLibrary'), 'MediaLibraryPage');
const Autopilot = page(() => import('@/pages/AutopilotSettings'), 'AutopilotSettings');
const Agents = page(() => import('@/pages/Agents'), 'AgentsPage');
const Automation = page(() => import('@/pages/AutomationManager'), 'AutomationManagerPage');
const Training = page(() => import('@/pages/TrainingCenter'), 'TrainingCenterPage');
const Projects = page(() => import('@/pages/ProjectManager'), 'ProjectManagerPage');
const Products = page(() => import('@/pages/ProductManager'), 'ProductManagerPage');
const Brand = page(() => import('@/pages/BrandKnowledge'), 'BrandKnowledgePage');
const Personality = page(() => import('@/pages/Personality'), 'PersonalityPage');
const Analytics = page(() => import('@/pages/Analytics'), 'AnalyticsPage');
const Accounts = page(() => import('@/pages/SocialAccounts'), 'SocialAccountsPage');
const Groups = page(() => import('@/pages/GroupsCard'), 'GroupsPage');
const Topics = page(() => import('@/pages/Topics'), 'TopicsPage');
const Instagram = page(() => import('@/pages/Instagram'), 'InstagramPage');
const Providers = page(() => import('@/pages/AIProviders'), 'AIProvidersPage');
const Models = page(() => import('@/pages/ModelManagement'), 'ModelManagementPage');
const Cloud = page(() => import('@/pages/Cloud'), 'CloudPage');
const Settings = page(() => import('@/pages/Settings'), 'SettingsPage');
const Onboarding = page(() => import('@/pages/Onboarding'), 'OnboardingPage');

export const PAGES: Record<PageId, Render> = {
  dashboard: (navigate) => <Dashboard navigate={navigate} />,
  activity: () => <Activity />,
  notifications: (navigate) => <Notifications navigate={navigate} />,
  studio: () => <Studio />,
  research: () => <Research />,
  ideas: () => <Ideas />,
  calendar: () => <Calendar />,
  scheduled: () => <Scheduled />,
  media: () => <Media />,
  autopilot: () => <Autopilot />,
  agents: () => <Agents />,
  automation: () => <Automation />,
  whatsapp: () => <WhatsApp />,
  'wa-customers': () => <WhatsApp view="customers" />,
  'wa-leads': () => <WhatsApp view="leads" />,
  'wa-settings': () => <WhatsApp view="settings" />,
  training: () => <Training />,
  projects: () => <Projects />,
  products: () => <Products />,
  brand: () => <Brand />,
  personality: () => <Personality />,
  analytics: () => <Analytics />,
  accounts: () => <Accounts />,
  groups: () => <Groups />,
  topics: () => <Topics />,
  instagram: () => <Instagram />,
  providers: () => <Providers />,
  models: () => <Models />,
  cloud: () => <Cloud />,
  settings: () => <Settings />,
  onboarding: () => <Onboarding />,
};

/** Pages that switch project themselves; they must not be restarted when the open project changes. */
export const KEEP_ON_SWITCH: PageId[] = ['onboarding', 'projects'];
