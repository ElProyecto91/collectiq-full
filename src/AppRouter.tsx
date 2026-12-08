import { createBrowserRouter, RouterProvider } from 'react-router-dom';
import { AppLayout } from '@/layouts';
import { RoutePaths } from '@/config';
import {
  CollectionPage, ExplorerPage, HomePage, ProfilePage,
  WishlistPage, CommunityPage, DecksPage, DeckDetailPage,
  StatsPage, AchievementsPage, MissionsPage, FriendsPage,
  PremiumPage, NotificationsPage, AdminPage, CollectablesHub,
} from '@/pages';
import { LoginPage } from '@/pages/LoginPage';
import { PublicProfilePage } from '@/pages/PublicProfilePage';
import { HouseholdPage } from '@/features/household/HouseholdPage';
import { OnboardingPage } from '@/pages/OnboardingPage';
import { CreateDeckPage } from '@/pages/CreateDeckPage';
import { MarketplacePage } from '@/pages/MarketplacePage';
import { BugReportPage } from '@/pages/BugReportPage';
import ScannerPage from '@/features/scanner/ScannerPage';
import { CardDetailsPage } from '@/features/catalog/pages/CardDetailsPage';
import { FunkoHomePage } from '@/features/funko/pages/FunkoHomePage';
import { FunkoScannerPage } from '@/features/funko/pages/FunkoScannerPage';
import { FunkoExplorerPage } from '@/features/funko/pages/FunkoExplorerPage';
import { FunkoWishlistPage } from '@/features/funko/pages/FunkoWishlistPage';
import { FunkoDetailPage } from '@/features/funko/pages/FunkoDetailPage';
import { FunkoStatsPage } from '@/features/funko/pages/FunkoStatsPage';
import { FunkoChecklistPage } from '@/features/funko/pages/FunkoChecklistPage';
import { FunkoEditItemPage } from '@/features/funko/pages/FunkoEditItemPage';
import { FunkoFoldersPage } from '@/features/funko/pages/FunkoFoldersPage';
import { PokemonHomePage } from '@/features/pokemon/pages/PokemonHomePage';
import { PokedexPage } from '@/features/pokemon/pages/PokedexPage';
import { PokedexDetailPage } from '@/features/pokemon/pages/PokedexDetailPage';
import { OnePieceHomePage } from '@/features/onepiece/pages/OnePieceHomePage';
import { OnePieceExplorerPage } from '@/features/onepiece/pages/OnePieceExplorerPage';
import { OnePieceCollectionPage } from '@/features/onepiece/pages/OnePieceCollectionPage';
import { OnePieceWishlistPage } from '@/features/onepiece/pages/OnePieceWishlistPage';
import { OnePieceStatsPage } from '@/features/onepiece/pages/OnePieceStatsPage';
import { OnePieceDeckBuilderPage } from '@/features/onepiece/pages/OnePieceDeckBuilderPage';
import { OnePieceScannerPage } from '@/features/onepiece/pages/OnePieceScannerPage';
import { LegoHomePage } from '@/features/lego/pages/LegoHomePage';
import { LegoSetsPage } from '@/features/lego/pages/LegoSetsPage';
import { LegoSetDetailPage } from '@/features/lego/pages/LegoSetDetailPage';
import { LegoPartsPage } from '@/features/lego/pages/LegoPartsPage';
import { LegoMySetsPage } from '@/features/lego/pages/LegoMySetsPage';
import { LegoPossibleSetsPage } from '@/features/lego/pages/LegoPossibleSetsPage';
import { LegoDetectivePage } from '@/features/lego/pages/LegoDetectivePage';
import { LegoRebuildPage } from '@/features/lego/pages/LegoRebuildPage';
import { LegoScannerPage } from '@/features/lego/pages/LegoScannerPage';

// Páginas pendientes de crear (backend ya listo)
// import { MagicHomePage } from '@/features/magic/pages/MagicHomePage';
// import { YugiohHomePage } from '@/features/yugioh/pages/YugiohHomePage';
// import { LorcanaHomePage } from '@/features/lorcana/pages/LorcanaHomePage';

const router = createBrowserRouter([
  {
    element: <AppLayout />,
    children: [
      { path: RoutePaths.Home,          element: <HomePage /> },
      { path: RoutePaths.Hub,           element: <CollectablesHub /> },
      { path: RoutePaths.Collection,    element: <CollectionPage /> },
      { path: RoutePaths.Explorer,      element: <ExplorerPage /> },
      { path: RoutePaths.CardDetails,   element: <CardDetailsPage /> },
      { path: RoutePaths.Wishlist,      element: <WishlistPage /> },
      { path: RoutePaths.Profile,       element: <ProfilePage /> },
      { path: RoutePaths.Share,         element: <HouseholdPage /> },
      { path: RoutePaths.Community,     element: <CommunityPage /> },
      { path: RoutePaths.Marketplace,   element: <MarketplacePage /> },
      { path: RoutePaths.Decks,         element: <DecksPage /> },
      { path: RoutePaths.DeckDetail,    element: <DeckDetailPage /> },
      { path: '/decks/new',             element: <CreateDeckPage /> },
      { path: RoutePaths.Stats,         element: <StatsPage /> },
      { path: RoutePaths.Achievements,  element: <AchievementsPage /> },
      { path: RoutePaths.Missions,      element: <MissionsPage /> },
      { path: RoutePaths.Friends,       element: <FriendsPage /> },
      { path: RoutePaths.Premium,       element: <PremiumPage /> },
      { path: RoutePaths.Notifications, element: <NotificationsPage /> },
      { path: RoutePaths.Admin,         element: <AdminPage /> },
      { path: RoutePaths.BugReport,     element: <BugReportPage /> },

      // Pokémon
      { path: RoutePaths.PokemonHome,   element: <PokemonHomePage /> },
      { path: RoutePaths.Pokedex,       element: <PokedexPage /> },
      { path: RoutePaths.PokedexDetail, element: <PokedexDetailPage /> },

      // Funko
      { path: RoutePaths.FunkoHome,      element: <FunkoHomePage /> },
      { path: RoutePaths.FunkoExplorer,  element: <FunkoExplorerPage /> },
      { path: RoutePaths.FunkoWishlist,  element: <FunkoWishlistPage /> },
      { path: RoutePaths.FunkoStats,     element: <FunkoStatsPage /> },
      { path: RoutePaths.FunkoChecklist, element: <FunkoChecklistPage /> },
      { path: RoutePaths.FunkoFolders,   element: <FunkoFoldersPage /> },
      { path: RoutePaths.FunkoEditItem,  element: <FunkoEditItemPage /> },
      { path: RoutePaths.FunkoDetail,    element: <FunkoDetailPage /> },

      // One Piece
      { path: RoutePaths.OnePieceHome,     element: <OnePieceHomePage /> },
      { path: RoutePaths.OnePieceExplorer, element: <OnePieceExplorerPage /> },
      { path: '/onepiece/collection',      element: <OnePieceCollectionPage /> },
      { path: '/onepiece/wishlist',        element: <OnePieceWishlistPage /> },
      { path: '/onepiece/stats',           element: <OnePieceStatsPage /> },
      { path: '/onepiece/deck-builder',    element: <OnePieceDeckBuilderPage /> },

      // LEGO
      { path: RoutePaths.LegoHome,      element: <LegoHomePage /> },
      { path: RoutePaths.LegoSets,      element: <LegoSetsPage /> },
      { path: RoutePaths.LegoSetDetail, element: <LegoSetDetailPage /> },
      { path: RoutePaths.LegoParts,     element: <LegoPartsPage /> },
      { path: RoutePaths.LegoMySets,    element: <LegoMySetsPage /> },
      { path: RoutePaths.LegoPossible,  element: <LegoPossibleSetsPage /> },
      { path: RoutePaths.LegoDetective, element: <LegoDetectivePage /> },
      { path: RoutePaths.LegoRebuild,   element: <LegoRebuildPage /> },
      { path: RoutePaths.LegoScan,      element: <LegoScannerPage /> },

      // Magic, Yu-Gi-Oh, Lorcana — rutas preparadas, páginas pendientes
      // { path: RoutePaths.MagicHome,   element: <MagicHomePage /> },
      // { path: RoutePaths.YugiohHome,  element: <YugiohHomePage /> },
      // { path: RoutePaths.LorcanaHome, element: <LorcanaHomePage /> },
    ],
  },
  { path: RoutePaths.Scanner,           element: <ScannerPage /> },
  { path: RoutePaths.FunkoScanner,      element: <FunkoScannerPage /> },
  { path: '/onepiece/scanner',          element: <OnePieceScannerPage /> },
  { path: '/login',                     element: <LoginPage /> },
  { path: '/onboarding',                element: <OnboardingPage /> },
  { path: '/u/:telegramId',             element: <PublicProfilePage /> },
]);

export function AppRouter() {
  return <RouterProvider router={router} />;
}