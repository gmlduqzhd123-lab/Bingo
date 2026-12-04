import { actions } from './shared.js';
import {
  getLiveMvpList,
  broadcastLiveState,
  broadcastLiveQuestion,
  broadcastLiveQuestionResult,
  broadcastLiveQuestionClosed,
  broadcastLiveCardVoteStart,
  broadcastLiveCardVoteEnd,
  refreshLiveCardVoteUI,
  getTopTileVote,
  refreshLiveHostUI,
  refreshLiveRaceBoard,
  closeHostLiveRoom,
  openHostLiveModal,
  openLiveLobbyOverlay,
  closeLiveLobbyOverlay,
  archiveLiveReport,
  exportLiveReportCsv
} from './liveHost.js';
import {
  loadRecentLiveRoom,
  joinStudentLiveRoom,
  openLiveJoinModal,
  initLiveStudent
} from './liveStudent.js';

export {
  openHostLiveModal,
  closeHostLiveRoom,
  openLiveJoinModal,
  broadcastLiveState,
  broadcastLiveQuestion,
  broadcastLiveQuestionResult,
  broadcastLiveQuestionClosed,
  broadcastLiveCardVoteStart,
  broadcastLiveCardVoteEnd,
  refreshLiveCardVoteUI,
  refreshLiveHostUI,
  refreshLiveRaceBoard,
  getTopTileVote,
  getLiveMvpList,
  openLiveLobbyOverlay,
  closeLiveLobbyOverlay,
  archiveLiveReport,
  exportLiveReportCsv
};

export function initLive() {
  actions.openHostLiveModal = openHostLiveModal;
  actions.closeHostLiveRoom = closeHostLiveRoom;
  actions.openLiveJoinModal = openLiveJoinModal;
  actions.broadcastLiveState = broadcastLiveState;
  actions.broadcastLiveQuestion = broadcastLiveQuestion;
  actions.broadcastLiveQuestionResult = broadcastLiveQuestionResult;
  actions.broadcastLiveQuestionClosed = broadcastLiveQuestionClosed;
  actions.broadcastLiveCardVoteStart = broadcastLiveCardVoteStart;
  actions.broadcastLiveCardVoteEnd = broadcastLiveCardVoteEnd;
  actions.refreshLiveCardVoteUI = refreshLiveCardVoteUI;
  actions.refreshLiveHostUI = refreshLiveHostUI;
  actions.refreshLiveRaceBoard = refreshLiveRaceBoard;
  actions.getTopTileVote = getTopTileVote;
  actions.getLiveMvpList = getLiveMvpList;
  actions.openLiveLobbyOverlay = openLiveLobbyOverlay;
  actions.archiveLiveReport = archiveLiveReport;
  actions.exportLiveReportCsv = exportLiveReportCsv;
  actions.getRecentLiveRoom = loadRecentLiveRoom;
  actions.resumeRecentLiveRoom = () => {
    const recent = loadRecentLiveRoom();
    if (!recent) return false;
    joinStudentLiveRoom(recent.code, recent.alias, recent.avatar || '🦊', recent.teamIdx ?? -1, recent);
    return true;
  };
  initLiveStudent();
}
